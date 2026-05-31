from __future__ import annotations

from collections import defaultdict
from csv import DictReader, writer as csv_writer
from datetime import date, datetime, timedelta
from decimal import Decimal
from hashlib import sha1
from io import BytesIO, StringIO
import json
import logging
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
from types import SimpleNamespace
from uuid import uuid4
import zipfile
from typing import Any, Callable, Iterable, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import Boolean, DateTime, Integer, JSON, Numeric, String, Text, Index, UniqueConstraint, func
from sqlalchemy.orm import Mapped, Session, mapped_column
from openpyxl import Workbook, load_workbook

from app.core.database import Base, SessionLocal, get_db
from app.core.security import LocalAuthUser, get_current_user
from .threshold_engine import (
    AggregateThresholdState,
    build_aggregate_threshold_key,
    evaluate_threshold_decision,
    is_aggregate_tracking_excluded_transaction,
    resolve_taxable_base_amount,
    sync_taxable_to_amount_fields,
)

router = APIRouter(prefix="/api/compliance/tds", tags=["Compliance - TDS"])
logger = logging.getLogger(__name__)

ComputeSourceMode = Literal["transaction", "ledger"]

COMPUTED_ROWS_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_COMPUTED_ROWS_CACHE_TTL_SECONDS", "300")))
COMPUTED_ROWS_CACHE_MAX_ENTRIES = max(4, int(os.getenv("TDS_COMPUTED_ROWS_CACHE_MAX_ENTRIES", "16")))
COMPUTED_ROWS_CACHE_LOCK = threading.Lock()
COMPUTED_ROWS_CACHE: dict[tuple[int, str, bool], dict[str, Any]] = {}
COMPUTED_SIGNATURE_CACHE_TTL_SECONDS = max(1, int(os.getenv("TDS_COMPUTED_SIGNATURE_CACHE_TTL_SECONDS", "10")))
COMPUTED_SIGNATURE_CACHE_LOCK = threading.Lock()
COMPUTED_SIGNATURE_CACHE: dict[tuple[int, str, bool], dict[str, Any]] = {}
EXCEL_ILLEGAL_CHARACTERS_RE = re.compile(r"[\x00-\x08\x0B\x0C\x0E-\x1F]")
EXCEL_MAX_CELL_CHARACTERS = 32767

ACCOUNTED_SNAPSHOT_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_ACCOUNTED_SNAPSHOT_CACHE_TTL_SECONDS", "300")))
ACCOUNTED_SNAPSHOT_CACHE_MAX_ENTRIES = max(4, int(os.getenv("TDS_ACCOUNTED_SNAPSHOT_CACHE_MAX_ENTRIES", "16")))
ACCOUNTED_SNAPSHOT_CACHE_LOCK = threading.Lock()
ACCOUNTED_SNAPSHOT_CACHE: dict[tuple[Any, ...], dict[str, Any]] = {}
ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS = max(1, int(os.getenv("TDS_ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS", "10")))
ACCOUNTED_SIGNATURE_CACHE_LOCK = threading.Lock()
ACCOUNTED_SIGNATURE_CACHE: dict[int, dict[str, Any]] = {}
ACCOUNTED_RESPONSE_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_ACCOUNTED_RESPONSE_CACHE_TTL_SECONDS", "300")))
ACCOUNTED_RESPONSE_CACHE_MAX_ENTRIES = max(8, int(os.getenv("TDS_ACCOUNTED_RESPONSE_CACHE_MAX_ENTRIES", "32")))
ACCOUNTED_RESPONSE_CACHE_LOCK = threading.Lock()
ACCOUNTED_RESPONSE_CACHE: dict[tuple[Any, ...], dict[str, Any]] = {}
TDS_ACCOUNTED_MAPPING_REQUIRED_MESSAGE = (
    "TDS payable ledger is not mapped. Go to Data Ingestion > Ledger Mapping and map at least one "
    "ledger as TDS payable to load TDS Accounted."
)

OPENING_CLOSING_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_OPENING_CLOSING_CACHE_TTL_SECONDS", "300")))
OPENING_CLOSING_CACHE_LOCK = threading.Lock()
OPENING_CLOSING_CACHE: dict[int, dict[str, Any]] = {}

FIND_RECORDS_BY_KEYS_CHUNK_SIZE = max(200, int(os.getenv("TDS_FIND_RECORDS_BY_KEYS_CHUNK_SIZE", "1200")))
LEDGER_VALIDATE_DEEP_DUP_SCAN_LIMIT = max(0, int(os.getenv("TDS_LEDGER_VALIDATE_DEEP_DUP_SCAN_LIMIT", "2500")))
INGESTION_SAVED_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_INGESTION_SAVED_CACHE_TTL_SECONDS", "45")))
INGESTION_SAVED_CACHE_MAX_ENTRIES = max(8, int(os.getenv("TDS_INGESTION_SAVED_CACHE_MAX_ENTRIES", "32")))
INGESTION_SAVED_CACHE_LOCK = threading.Lock()
INGESTION_SAVED_CACHE: dict[tuple[int, str, str, str], dict[str, Any]] = {}
LEDGER_VOUCHER_DEFAULTS_CACHE_TTL_SECONDS = max(5, int(os.getenv("TDS_LEDGER_VOUCHER_DEFAULTS_CACHE_TTL_SECONDS", "120")))
LEDGER_VOUCHER_DEFAULTS_CACHE_MAX_ENTRIES = max(8, int(os.getenv("TDS_LEDGER_VOUCHER_DEFAULTS_CACHE_MAX_ENTRIES", "32")))
LEDGER_VOUCHER_DEFAULTS_CACHE_LOCK = threading.Lock()
LEDGER_VOUCHER_DEFAULTS_CACHE: dict[tuple[int, str], dict[str, Any]] = {}
VALIDATION_JOB_TTL_SECONDS = max(120, int(os.getenv("TDS_VALIDATION_JOB_TTL_SECONDS", "900")))
VALIDATION_JOB_MAX_ENTRIES = max(8, int(os.getenv("TDS_VALIDATION_JOB_MAX_ENTRIES", "64")))
VALIDATION_JOB_LOCK = threading.Lock()
VALIDATION_JOBS: dict[str, dict[str, Any]] = {}
VALIDATION_INLINE_PREVIEW_MAX_ROWS = max(200, int(os.getenv("TDS_VALIDATION_INLINE_PREVIEW_MAX_ROWS", "5000")))
VALIDATION_INLINE_ERRORS_MAX_ROWS = max(200, int(os.getenv("TDS_VALIDATION_INLINE_ERRORS_MAX_ROWS", "5000")))
VALIDATION_INLINE_IGNORED_MAX_ROWS = max(200, int(os.getenv("TDS_VALIDATION_INLINE_IGNORED_MAX_ROWS", "2000")))


class TdsRecord(Base):
    __tablename__ = "compliance_tds_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    record_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    record_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsUploadLog(Base):
    __tablename__ = "compliance_tds_upload_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    upload_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    ingestion_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="validated")
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsUploadErrorLog(Base):
    __tablename__ = "compliance_tds_upload_error_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    upload_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    ingestion_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    row_number: Mapped[int] = mapped_column(Integer, nullable=False)
    error_code: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    row_data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


class ComplianceTracesFile(Base):
    __tablename__ = "compliance_traces_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    client_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    tan: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    financial_year: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    assessment_year: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    quarter: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    return_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    raw_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    summary_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


class ComplianceTracesDeductee(Base):
    __tablename__ = "compliance_traces_deductees"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    traces_file_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    client_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    tan: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    financial_year: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    quarter: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    return_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    challan_no: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="")
    pan: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    deductee_name: Mapped[str] = mapped_column(String(180), nullable=False, default="")
    section: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    booking_date: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    transaction_date: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    deduction_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    traces_tds: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


class TdsValidationIssue(Base):
    __tablename__ = "compliance_tds_validation_issues"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    validation_run_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    module: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="tds")
    stage: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="processing")
    issue_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    record_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    pan: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    vendor: Mapped[str] = mapped_column(String(120), index=True, nullable=False, default="")
    section: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="open")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsAuditEvent(Base):
    __tablename__ = "compliance_tds_audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    module: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="tds")
    actor: Mapped[str] = mapped_column(String(120), index=True, nullable=False, default="system")
    entity_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="record")
    entity_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="logged")
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    before_values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    after_values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


class TdsMismatchAlert(Base):
    __tablename__ = "compliance_tds_mismatch_alerts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    alert_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    source_module: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="tds")
    severity: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="medium")
    pan: Mapped[str] = mapped_column(String(16), index=True, nullable=False, default="")
    vendor: Mapped[str] = mapped_column(String(120), index=True, nullable=False, default="")
    section: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="")
    record_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="open")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsExclusionRule(Base):
    __tablename__ = "compliance_tds_exclusion_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    rule_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    ledger_keyword: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    default_excluded: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allow_override: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    created_by: Mapped[str] = mapped_column(String(120), default="system", nullable=False)
    updated_by: Mapped[str] = mapped_column(String(120), default="system", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsExclusionOverride(Base):
    __tablename__ = "compliance_tds_exclusion_overrides"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    record_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    include_record: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    actor: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


class TdsProcessingBatch(Base):
    __tablename__ = "compliance_tds_processing_batches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    batch_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    batch_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False, default="tds_compute")
    status: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="completed")
    total_records: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    processed_records: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_records: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chunk_size: Mapped[int] = mapped_column(Integer, nullable=False, default=500)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class LowerNoDeduction(Base):
    __tablename__ = "lower_no_deduction"
    __table_args__ = (
        UniqueConstraint(
            "entity_id",
            "pan",
            "financial_year",
            "certificate_number",
            name="uq_lower_no_deduction_entity_pan_fy_cert",
        ),
        Index("ix_lower_no_deduction_entity_pan_fy", "entity_id", "pan", "financial_year"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    entity_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    deductee_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    pan: Mapped[str] = mapped_column(String(16), nullable=False)
    financial_year: Mapped[str] = mapped_column(String(16), nullable=False)
    certificate_number: Mapped[str] = mapped_column(String(128), nullable=False)
    validation_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    validity_status: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")
    remarks: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class TdsUpsert(BaseModel):
    record_type: str = Field(min_length=2, max_length=64)
    record_key: str = Field(min_length=1, max_length=128)
    payload: dict[str, Any] = Field(default_factory=dict)
    amount: float | None = None
    notes: str | None = None
    status: str = "active"


class ReconciliationWorkflowActionRequest(BaseModel):
    transaction_key: str = Field(min_length=1, max_length=128)
    action: Literal["mark_reviewed", "resolve_variance", "approve", "close", "status_update", "assign", "comment"] = "status_update"
    workflow_status: Literal["Pending Review", "In Progress", "Resolved", "Approved", "Closed"] | None = None
    assignee: str | None = Field(default=None, max_length=120)
    comment: str | None = Field(default=None, max_length=1000)
    actor: str | None = Field(default=None, max_length=120)

    @field_validator("transaction_key")
    @classmethod
    def _validate_transaction_key(cls, value: str) -> str:
        cleaned = str(value or "").strip()
        if not cleaned:
            raise ValueError("transaction_key is required")
        return cleaned


class BulkUploadRequest(BaseModel):
    upload_type: Literal["books", "tds_payable", "traces_conso", "challan"]
    rows: list[dict[str, Any]] = Field(default_factory=list)


class ComputeRequest(BaseModel):
    tolerance: float = 1.0
    round_off: float = 0.0
    transaction_keys: list[str] = Field(default_factory=list)
    source_mode: ComputeSourceMode = "transaction"


class ComputeTransactionActionRequest(BaseModel):
    action: Literal["edit", "override", "recompute", "approve", "reject", "delete", "restore"]
    transaction_keys: list[str] = Field(default_factory=list)
    remarks: str = Field(default="", max_length=500)
    override: dict[str, Any] = Field(default_factory=dict)
    tolerance: float = Field(default=1.0, ge=0)
    round_off: float = 0.0
    source_mode: ComputeSourceMode = "transaction"


class VarianceToleranceRequest(BaseModel):
    amount_tolerance: float = Field(default=1.0, ge=0)
    percentage_tolerance: float = Field(default=1.0, ge=0)
    round_off_limit: float = Field(default=1.0, ge=0)


class VarianceRoundOffApplyRequest(BaseModel):
    comparison_type: Literal["books_vs_traces", "traces_vs_applicable", "books_vs_applicable", "traces_vs_tds_working"] = "books_vs_traces"
    amount_tolerance: float | None = Field(default=None, ge=0)
    percentage_tolerance: float | None = Field(default=None, ge=0)
    round_off_limit: float | None = Field(default=None, ge=0)
    financial_year: str | None = None
    tax_year: str | None = None
    pan: str | None = None
    vendor: str | None = None
    section: str | None = None
    challan: str | None = None
    variance_status: str | None = None
    tolerance_status: str | None = None


class ApprovalRequest(BaseModel):
    mode: Literal["books", "calculated"]
    lock_values: bool = True


class ApprovalOverrideRequest(BaseModel):
    transaction_key: str = Field(min_length=1, max_length=128)
    selected_reportable_value: float = Field(ge=0)
    reason: str = Field(min_length=3, max_length=500)


class ApprovalApplyRequest(BaseModel):
    level: Literal["transaction", "pan", "section"]
    values: list[str] = Field(default_factory=list)
    lock_values: bool = True


class AdjustmentLine(BaseModel):
    quarter: str = Field(min_length=2, max_length=16)
    section: str = Field(min_length=2, max_length=32)
    amount: float


class AdjustmentRequest(BaseModel):
    lines: list[AdjustmentLine]

    @field_validator("lines")
    @classmethod
    def validate_zero_sum(cls, lines: list[AdjustmentLine]) -> list[AdjustmentLine]:
        total = sum(line.amount for line in lines)
        if abs(total) > 0.001:
            raise ValueError("Total adjustment must be zero before finalization")
        return lines


class AdjustmentEntryInput(BaseModel):
    quarter: str = Field(min_length=2, max_length=16)
    pan: str = Field(min_length=5, max_length=16)
    vendor: str = Field(min_length=1, max_length=120)
    section: str = Field(min_length=2, max_length=32)
    adjustment_amount: float
    reason: str = Field(min_length=2, max_length=300)
    remarks: str | None = Field(default="", max_length=500)
    adjustment_type: Literal["manual", "system"] = "manual"


class AdjustmentsSaveRequest(BaseModel):
    entries: list[AdjustmentEntryInput] = Field(default_factory=list)

    @field_validator("entries")
    @classmethod
    def validate_quarter_wise_zero_sum(cls, entries: list[AdjustmentEntryInput]) -> list[AdjustmentEntryInput]:
        if not entries:
            raise ValueError("At least one adjustment entry is required")
        quarter_totals: dict[str, float] = defaultdict(float)
        for entry in entries:
            quarter_totals[str(entry.quarter).strip().upper()] += _safe_float(entry.adjustment_amount)
        invalid = [q for q, total in quarter_totals.items() if abs(total) > 0.001]
        if invalid:
            raise ValueError(f"Adjustment total must be zero for each quarter before save. Unbalanced: {', '.join(invalid)}")
        return entries


class AdjustmentActionRequest(BaseModel):
    quarter: str = Field(min_length=2, max_length=16)
    remarks: str | None = Field(default="", max_length=500)


class SectionOverrideRequest(BaseModel):
    transaction_key: str
    section: str


class SectionBulkAssignRequest(BaseModel):
    transaction_keys: list[str] = Field(default_factory=list)
    section: str = Field(min_length=2, max_length=32)


class IngestionCommitRequest(BaseModel):
    upload_id: str = Field(min_length=8, max_length=64)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    validation_job_id: str = Field(default="", max_length=32)
    mode: Literal["prompt", "overwrite", "append"] = "prompt"


class TracesSaveRequest(BaseModel):
    upload_id: str = Field(default="", max_length=80)
    structured_data: dict[str, Any] = Field(default_factory=dict)
    summary: dict[str, Any] = Field(default_factory=dict)
    meta: dict[str, Any] = Field(default_factory=dict)
    mode: Literal["prompt", "overwrite", "append"] = "prompt"


class TracesExportRequest(BaseModel):
    structured_data: dict[str, Any] | None = None
    format: Literal["xlsx", "csv", "pdf"] = "xlsx"
    fy: str = ""
    ay: str = ""
    quarter: str = ""
    return_type: str = ""


class TransactionDeleteRequest(BaseModel):
    record_keys: list[str] = Field(default_factory=list)


class TransactionSaveSummaryRequest(BaseModel):
    rows: list[dict[str, Any]] = Field(default_factory=list)
    validation_job_id: str = Field(default="", max_length=32)
    preview_limit: int = Field(default=0, ge=0, le=10000)


def _save_summary_sort_value(payload: dict[str, Any], sort_by: str) -> str:
    key = str(sort_by or "").strip().lower()
    if key == "voucher_no":
        return str(payload.get("voucher_no") or payload.get("reference") or payload.get("vch no") or "")
    if key == "party_name":
        return str(payload.get("party_name") or payload.get("against_ledger") or payload.get("partname/A/c name") or "")
    if key == "status":
        return str(payload.get("status") or "")
    if key == "accounting_date":
        return str(_payload_find_value(payload, ["accounting_date", "Accounting date", "acounting date", "date"]) or "")
    if key == "invoice_date":
        return str(_payload_find_value(payload, ["invoice_date", "Invoice date", "against_invoice_date", "against Invoice date"]) or "")
    if key == "tds_deducted_date":
        return str(_payload_find_value(payload, ["tds_deducted_date", "TDS Deducted Date", "deduction_date", "Deduction Date"]) or "")
    if key == "amount":
        amount = _safe_float(
            payload.get("amount"),
            _safe_float(payload.get("taxable_value"), _safe_float(payload.get("debit_amount"), _safe_float(payload.get("credit_amount")))),
        )
        return f"{amount:020.6f}"
    return str(payload.get(sort_by) or "")


def _build_transaction_save_summary_items(
    *,
    ingestion_type: Literal["transactions", "tds_working", "ledger"],
    source_rows: list[dict[str, Any]],
    existing_by_key: dict[str, dict[str, Any]],
    local_id_start_index: int = 1,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    counts: dict[str, int] = {"new": 0, "modified": 0, "deleted": 0, "duplicate": 0, "invalid": 0}
    items: list[dict[str, Any]] = []
    local_id_prefix = {
        "transactions": "tx-summary",
        "tds_working": "tdsw-summary",
        "ledger": "ledger-summary",
    }[ingestion_type]
    for offset, source in enumerate(source_rows, start=0):
        index = local_id_start_index + offset
        payload = _json_safe(dict(source or {}))
        row_marked_deleted = bool(payload.get("__row_deleted"))
        payload.pop("__row_deleted", None)
        fallback_key = str(
            payload.get("record_key")
            or payload.get("voucher_no")
            or payload.get("reference")
            or (f"LEDGER-{index}" if ingestion_type == "ledger" else f"TXN-{index}")
        ).strip()
        if ingestion_type == "ledger":
            record_key, _ = _resolve_ledger_record_key(payload, fallback=fallback_key)
        else:
            record_key, _ = _resolve_transaction_record_key(payload, fallback=fallback_key)
        row_status = str(payload.get("status") or "valid").strip().lower()
        category = "new"
        changed_fields: list[str] = []
        validation_errors: list[str] = []
        existing_payload: dict[str, Any] = {}
        saveable = True

        if row_marked_deleted:
            existing_payload = existing_by_key.get(record_key, {})
            category = "deleted"
            row_status_label = "Deleted"
            saveable = bool(existing_payload)
            if not saveable:
                row_status_label = "Delete Skipped"
                validation_errors = ["Row marked for delete, but no saved record matched this record key."]
        elif row_status != "valid":
            category = "invalid"
            row_status_label = "Invalid"
            saveable = False
            errors_value = payload.get("errors")
            if isinstance(errors_value, list):
                validation_errors = [str(x).strip() for x in errors_value if str(x).strip()]
            if not validation_errors:
                validation_errors = ["Validation errors found in upload row."]
        else:
            existing_payload = existing_by_key.get(record_key, {})
            if existing_payload:
                changed_fields = (
                    _ledger_changed_fields(existing_payload, payload, fallback_record_key=record_key)
                    if ingestion_type == "ledger"
                    else _transaction_changed_fields(existing_payload, payload, fallback_record_key=record_key)
                )
                if changed_fields:
                    category = "modified"
                    row_status_label = "Modified"
                else:
                    category = "duplicate"
                    row_status_label = "Duplicate"
            else:
                row_status_label = "New"

        counts[category] = counts.get(category, 0) + 1
        items.append(
            {
                "local_id": f"{local_id_prefix}-{index}-{record_key or 'row'}",
                "record_key": record_key,
                "voucher_no": str(payload.get("voucher_no") or payload.get("reference") or ""),
                "accounting_date": _normalize_ymd_date(
                    _payload_find_value(payload, ["accounting_date", "Accounting date", "acounting date", "date"])
                ),
                "invoice_date": _normalize_ymd_date(
                    _payload_find_value(payload, ["invoice_date", "Invoice date", "against_invoice_date", "against Invoice date"])
                ),
                "tds_deducted_date": _normalize_ymd_date(
                    _payload_find_value(
                        payload,
                        [
                            "tds_deducted_date",
                            "TDS Deducted Date",
                            "tds deducted date",
                            "deduction_date",
                            "Deduction Date",
                            "against_invoice_date",
                            "against Invoice date",
                        ],
                    )
                ),
                "party_name": str(payload.get("party_name") or payload.get("against_ledger") or payload.get("partname/A/c name") or ""),
                "party_pan": str(payload.get("party_pan") or payload.get("pan") or ""),
                "section": str(payload.get("section") or payload.get("tagging") or payload.get("entry_type") or ""),
                "amount": _safe_float(
                    payload.get("amount"),
                    _safe_float(payload.get("taxable_value"), _safe_float(payload.get("debit_amount"), _safe_float(payload.get("credit_amount")))),
                ),
                "status": str(payload.get("status") or ""),
                "category": category,
                "row_status": row_status_label,
                "saveable": saveable,
                "changed_fields": changed_fields,
                "validation_errors": validation_errors,
                "existing_data": existing_payload,
                "new_data": payload,
            }
        )
    return items, counts


class ChartOfAccountsMappingRowInput(BaseModel):
    primary_group: str = Field(min_length=1, max_length=255)
    category: Literal["Capital", "Liabilities", "Asset", "Income", "Expense"] = "Expense"
    mapping_update: Literal["auto", "manual"] = "auto"
    secondary_group: str | None = Field(default="", max_length=255)


class ChartOfAccountsMappingSaveRequest(BaseModel):
    rows: list[ChartOfAccountsMappingRowInput] = Field(default_factory=list)


class TdsPayableLedgerMappingRowInput(BaseModel):
    ledger_name: str = Field(min_length=1, max_length=255)
    hierarchy: str = Field(default="", max_length=1024)
    primary_group: str = Field(default="", max_length=255)
    secondary_group: str = Field(default="", max_length=255)
    branch: str = Field(default="", max_length=255)
    ledger_mapping_category: Literal[
        "unmapped",
        "tds_payable",
        "tds_receivable",
        "advance_tax",
        "gst_input",
        "gst_output",
        "gst_input_rcm",
        "gst_output_rcm",
        "cash_bank",
        "debtors_goods",
        "debtors_services",
        "debtors_fixed_asset",
        "creditors_goods",
        "creditors_expense",
        "creditors_fixed_asset",
        "salary_payable",
        "branch_control",
        "purchase_goods",
        "plant_machinery",
        "equipment",
        "building",
        "furniture",
        "land",
        "motor_vehicle",
        "purchase_other_fixed_asset",
        "sale_goods",
        "scrap_sale",
        "sale_other_fixed_asset",
        "salary",
        "expenses",
        "dividend",
        "investment",
        "shareholders",
        "salary_advance",
        "secured_loan",
        "unsecured_loan",
    ] = "unmapped"
    treat_as_tds_payable: bool = False
    mapping_update: Literal["auto", "manual"] = "auto"


class TdsPayableLedgerMappingSaveRequest(BaseModel):
    rows: list[TdsPayableLedgerMappingRowInput] = Field(default_factory=list)


class LedgerVoucherMappingRowInput(BaseModel):
    financial_year: str = Field(default="", max_length=16)
    branch: str = Field(default="", max_length=255)
    voucher_type: str = Field(min_length=1, max_length=255)
    tds_computation_status: Literal["include", "exclude"] = "include"
    mapping_update: Literal["auto", "manual"] = "auto"


class LedgerVoucherMappingSaveRequest(BaseModel):
    rows: list[LedgerVoucherMappingRowInput] = Field(default_factory=list)


class ChallanMergeRequest(BaseModel):
    primary_challan: str = Field(min_length=1, max_length=128)
    duplicate_challan: str = Field(min_length=1, max_length=128)


class ChallanMapRequest(BaseModel):
    challan_no: str = Field(min_length=1, max_length=128)
    transaction_keys: list[str] = Field(default_factory=list)
    override: bool = False


class ChallanManualUploadRequest(BaseModel):
    challan_no: str = Field(min_length=1, max_length=128)
    bsr_code: str = Field(default="", max_length=32)
    deposit_date: str = Field(default="", max_length=32)
    amount_paid: float = Field(default=0.0, ge=0)
    remarks: str = Field(default="", max_length=500)


class ChallanBooksPaymentActionRequest(BaseModel):
    action: Literal["manual_challan", "mark_misclassified"]
    challan_no: str = Field(default="", max_length=128)
    bsr_code: str = Field(default="", max_length=32)
    deposit_date: str = Field(default="", max_length=32)
    amount_paid: float | None = Field(default=None, ge=0)
    remarks: str = Field(default="", max_length=500)


class LedgerClassificationOverrideRequest(BaseModel):
    record_key: str = Field(min_length=1, max_length=128)
    classification: Literal["opening", "deduction", "payment", "transfer", "adjustment", "others"]
    reason: str = Field(min_length=3, max_length=500)


class MasterSaveRequest(BaseModel):
    record_key: str = Field(min_length=1, max_length=128)
    payload: dict[str, Any] = Field(default_factory=dict)
    status: str = "active"
    entity_id: int | None = None


class MasterUploadRequest(BaseModel):
    rows: list[dict[str, Any]] = Field(default_factory=list)


class ValidationRunRequest(BaseModel):
    module: str = Field(default="tds", min_length=2, max_length=64)
    stage: str = Field(default="processing", min_length=2, max_length=64)
    records: list[dict[str, Any]] = Field(default_factory=list)


class ExclusionRuleRequest(BaseModel):
    rule_key: str = Field(min_length=2, max_length=128)
    ledger_keyword: str = Field(min_length=2, max_length=128)
    default_excluded: bool = True
    allow_override: bool = True
    status: str = "active"


class ExclusionOverrideRequest(BaseModel):
    record_key: str = Field(min_length=1, max_length=128)
    include_record: bool = True
    reason: str = Field(min_length=3, max_length=300)


class BatchComputeRequest(BaseModel):
    chunk_size: int = Field(default=500, ge=100, le=5000)
    tolerance: float = Field(default=1.0, ge=0)
    round_off: float = Field(default=0.0, ge=0)


class DeducteeRowInput(BaseModel):
    id: int | None = None
    name: str = Field(min_length=1, max_length=180)
    pan: str = Field(min_length=10, max_length=16)
    residential_status: str = Field(default="Resident", min_length=1, max_length=64)
    person_status: str = Field(default="Individual", min_length=1, max_length=64)
    employee: str = Field(default="No", min_length=1, max_length=16)
    pan_validity_status: str = Field(default="pending", min_length=1, max_length=120)
    last_pan_validation_date: str | None = Field(default=None, max_length=32)


class DeducteeValidateRequest(BaseModel):
    entity_id: int
    rows: list[DeducteeRowInput] = Field(default_factory=list)


class DeducteeUploadPreviewRequest(BaseModel):
    entity_id: int
    rows: list[dict[str, Any]] = Field(default_factory=list)


class DeducteeBatchSaveRequest(BaseModel):
    entity_id: int
    create: list[DeducteeRowInput] = Field(default_factory=list)
    update: list[DeducteeRowInput] = Field(default_factory=list)
    delete: list[dict[str, Any]] = Field(default_factory=list)
    client_version: str | None = None


class TracesPlaywrightStartRequest(BaseModel):
    entity_id: int
    user_id: str = Field(min_length=4, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class TracesPlaywrightSessionRequest(BaseModel):
    session_id: str = Field(min_length=8, max_length=128)


class LowerNoDeductionSaveRow(BaseModel):
    id: int | None = None
    deductee_id: int | None = None
    deductee_name: str = Field(default="", max_length=180)
    pan: str = Field(default="", max_length=16)
    financial_year: str = Field(default="", max_length=16)
    certificate_number: str = Field(default="", max_length=128)
    validation_status: str = Field(default="pending", max_length=32)
    remarks: str | None = Field(default="", max_length=500)


class LowerNoDeductionSaveRequest(BaseModel):
    entity_id: int
    rows: list[LowerNoDeductionSaveRow] = Field(default_factory=list)
    certificates: list[LowerNoDeductionSaveRow] = Field(default_factory=list)
    selected_financial_year: str | None = Field(default=None, max_length=16)


class LowerNoDeductionBulkValidateRequest(BaseModel):
    entity_id: int
    row_ids: list[int] = Field(default_factory=list)


class AccountedWithoutExpenseTagRowInput(BaseModel):
    record_key: str = Field(default="", max_length=128)
    voucher_key: str = Field(default="", max_length=255)
    branch: str = Field(default="", max_length=255)
    accounting_date: str = Field(default="", max_length=32)
    voucher_type: str = Field(default="", max_length=255)
    voucher_no: str = Field(default="", max_length=255)
    ref_type: str = Field(default="", max_length=255)
    ref_no: str = Field(default="", max_length=255)
    party_name: str = Field(default="", max_length=255)
    tds_ledger_name: str = Field(default="", max_length=255)
    invoice_no: str = Field(default="", max_length=255)
    expense_tag: str = Field(default="", max_length=255)
    remarks: str = Field(default="", max_length=1024)
    financial_year: str = Field(default="", max_length=16)
    month_bucket: str = Field(default="", max_length=16)
    month_label: str = Field(default="", max_length=32)
    manual_voucher_type: str = Field(default="", max_length=255)
    manual_voucher_no: str = Field(default="", max_length=255)
    transaction_map: str = Field(default="", max_length=255)
    mapped_nature_of_expense: str = Field(default="", max_length=1024)
    mapped_taxable_value: float | None = None
    mapped_gst_total: float | None = None
    mapped_invoice_value: float | None = None
    without_expense_action: str = Field(default="", max_length=64)


class AccountedWithoutExpenseTagSaveRequest(BaseModel):
    rows: list[AccountedWithoutExpenseTagRowInput] = Field(default_factory=list)


PAN_REGEX = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_REGEX = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
TAN_REGEX = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
FINANCIAL_YEAR_REGEX = re.compile(r"^\d{4}-\d{2}$")
LOWER_NO_DEDUCTION_TEMPLATE_HEADERS = ["Deductee Name", "PAN", "Financial Year", "Certificate Number"]
LOWER_NO_DEDUCTION_WRITE_ROLES = {"super_admin", "admin", "accountant", "finance", "manager", "operator"}
COMPUTATION_WRITE_ROLES = {"super_admin", "admin", "accountant", "finance", "manager", "operator"}
COMPUTATION_APPROVAL_ROLES = {"super_admin", "admin", "finance", "manager"}
MASTER_TYPES: dict[str, str] = {
    "deductor": "deductor_master",
    "upload_config": "upload_config_master",
    "vendor": "vendor_master",
    "customer": "customer_master",
    "deductee": "deductee_master",
    "applicability": "applicability_master",
    "lower_deduction": "lower_deduction_master",
    "exclusion": "exclusion_master",
    "no_deduction": "no_deduction_master",
    "person": "person_master",
    "keyword": "keyword_master",
}
DEDUCTOR_TYPE_OPTIONS: tuple[str, ...] = (
    "Artificial Juridical Person",
    "Association of Person (AOP)",
    "Association of Person (Trust)",
    "Autonomous body (Central Govt.)",
    "Autonomous body (State Govt.)",
    "Body of Individuals",
    "Branch / Division of Company",
    "Central Government",
    "Company",
    "Firm",
    "Individual/HUF",
    "Local Authority (Central Govt.)",
    "Local Authority (State Govt.)",
    "State Government",
)

PROJECT_ROOT = Path(__file__).resolve().parents[3]
TRACES_PLAYWRIGHT_HELPER = Path(__file__).resolve().parent / "scripts" / "traces_playwright_login_helper.cjs"
TRACES_PLAYWRIGHT_MODULE = PROJECT_ROOT / "module" / "compliance_26AS" / "backend" / "node_modules" / "playwright"
TRACES_PLAYWRIGHT_SESSION_ROOT = Path(tempfile.gettempdir()) / "edox_traces_playwright_sessions"
TRACES_PLAYWRIGHT_SESSION_ROOT.mkdir(parents=True, exist_ok=True)
TRACES_PLAYWRIGHT_LOCK = threading.Lock()
TRACES_PLAYWRIGHT_SESSIONS: dict[str, dict[str, Any]] = {}


def _now_iso() -> str:
    return datetime.utcnow().isoformat()


def _read_json_file(path_obj: Path) -> dict[str, Any]:
    try:
        if not path_obj.exists():
            return {}
        raw = path_obj.read_text(encoding="utf-8")
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_json_file(path_obj: Path, data: dict[str, Any]) -> None:
    path_obj.parent.mkdir(parents=True, exist_ok=True)
    path_obj.write_text(json.dumps(data, ensure_ascii=True, indent=2), encoding="utf-8")


def _set_traces_session_command(command_file: Path, command: str) -> None:
    _write_json_file(
        command_file,
        {
            "command": command,
            "issued_at": _now_iso(),
        },
    )


def _session_is_terminal(state: str) -> bool:
    return state in {
        "failed",
        "stopped",
        "closed_by_user",
        "permission_denied",
        "session_expired",
        "authenticated_session_ready",
    }


def _collect_traces_session_status(session: dict[str, Any]) -> dict[str, Any]:
    status_file = Path(session["status_file"])
    process = session.get("process")
    persisted = _read_json_file(status_file)
    state = str(persisted.get("state") or session.get("state") or "starting")
    message = str(persisted.get("message") or session.get("message") or "")
    current_url = str(persisted.get("current_url") or "")

    if process and process.poll() is not None and not _session_is_terminal(state):
        state = "process_exited"
        message = message or "Playwright helper process exited."

    session["state"] = state
    session["message"] = message
    session["current_url"] = current_url
    session["updated_at"] = str(persisted.get("updated_at") or _now_iso())
    session["filled_result"] = persisted.get("filled_result")

    return {
        "session_id": session["session_id"],
        "state": state,
        "message": message,
        "current_url": current_url,
        "started_at": session.get("started_at"),
        "updated_at": session.get("updated_at"),
        "pid": session.get("pid"),
        "traces_url": session.get("traces_url"),
        "filled_result": session.get("filled_result"),
    }


def _stop_traces_session_process(session: dict[str, Any], reason: str) -> None:
    command_file = Path(session["command_file"])
    process = session.get("process")
    try:
        _set_traces_session_command(command_file, "stop")
    except Exception:
        pass
    if process and process.poll() is None:
        try:
            process.terminate()
            process.wait(timeout=5)
        except Exception:
            try:
                process.kill()
            except Exception:
                pass
    session["state"] = "stopped"
    session["message"] = reason
    session["updated_at"] = _now_iso()
    _write_json_file(
        Path(session["status_file"]),
        {
            "session_id": session["session_id"],
            "state": "stopped",
            "message": reason,
            "updated_at": session["updated_at"],
            "current_url": session.get("current_url", ""),
        },
    )


def _get_scoped_traces_session(session_id: str, company_id: int, actor: str) -> dict[str, Any]:
    with TRACES_PLAYWRIGHT_LOCK:
        session = TRACES_PLAYWRIGHT_SESSIONS.get(session_id)
        if not session:
            raise HTTPException(status_code=404, detail="TRACES Playwright session not found")
        if int(session.get("company_id") or 0) != int(company_id):
            raise HTTPException(status_code=403, detail="Session is out of current company scope")
        if str(session.get("actor") or "") != str(actor):
            raise HTTPException(status_code=403, detail="Session belongs to another user")
        return session


def _company_scope(company_id: int | None) -> int:
    if not company_id or company_id <= 0:
        raise HTTPException(status_code=400, detail="Missing company_id")
    return company_id


def _resolve_entity_scope(company_id: int | None, entity_id: int | None) -> int:
    cid = _company_scope(company_id)
    if entity_id is not None and int(entity_id) != int(cid):
        raise HTTPException(status_code=403, detail="Entity mismatch for current company scope")
    return cid


def _serialize_record(row: TdsRecord) -> dict[str, Any]:
    return {
        "id": row.id,
        "company_id": row.company_id,
        "record_type": row.record_type,
        "record_key": row.record_key,
        "status": row.status,
        "amount": float(row.amount) if row.amount is not None else None,
        "payload": row.payload or {},
        "notes": row.notes,
        "approved": row.approved,
        "locked": row.locked,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _list_records(db: Session, company_id: int, record_type: str, order_desc: bool = True) -> list[TdsRecord]:
    query = db.query(TdsRecord).filter(TdsRecord.company_id == company_id, TdsRecord.record_type == record_type)
    if order_desc:
        query = query.order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
    return query.all()


def _clear_accounted_caches(company_id: int) -> None:
    with ACCOUNTED_SNAPSHOT_CACHE_LOCK:
        for cache_key in list(ACCOUNTED_SNAPSHOT_CACHE.keys()):
            if cache_key and cache_key[0] == company_id:
                ACCOUNTED_SNAPSHOT_CACHE.pop(cache_key, None)
    with ACCOUNTED_SIGNATURE_CACHE_LOCK:
        ACCOUNTED_SIGNATURE_CACHE.pop(company_id, None)
    with ACCOUNTED_RESPONSE_CACHE_LOCK:
        for cache_key in list(ACCOUNTED_RESPONSE_CACHE.keys()):
            if cache_key and cache_key[0] == company_id:
                ACCOUNTED_RESPONSE_CACHE.pop(cache_key, None)
    with OPENING_CLOSING_CACHE_LOCK:
        OPENING_CLOSING_CACHE.pop(company_id, None)


def _accounted_snapshot_signature(db: Session, company_id: int) -> tuple[Any, ...]:
    with ACCOUNTED_SIGNATURE_CACHE_LOCK:
        cached_entry = ACCOUNTED_SIGNATURE_CACHE.get(company_id)
        if cached_entry:
            cached_at = cached_entry.get("cached_at")
            cached_signature = cached_entry.get("signature")
            if (
                isinstance(cached_at, datetime)
                and isinstance(cached_signature, tuple)
                and (datetime.utcnow() - cached_at).total_seconds() <= ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS
            ):
                return cached_signature

    signature = (
        _record_type_signature(db, company_id, "ledger_entry"),
        _record_type_signature(db, company_id, "transaction"),
        _record_type_signature(db, company_id, "tds_working"),
        _record_type_signature(db, company_id, "chart_of_accounts"),
        _record_type_signature(db, company_id, "tds_payable_ledger_mapping"),
        _record_type_signature(db, company_id, "deductee_master"),
        _record_type_signature(db, company_id, "tds_accounted_without_expense_tag"),
    )
    with ACCOUNTED_SIGNATURE_CACHE_LOCK:
        ACCOUNTED_SIGNATURE_CACHE[company_id] = {
            "cached_at": datetime.utcnow(),
            "signature": signature,
        }
    return signature


def _normalize_accounted_without_expense_tag_payload(payload: dict[str, Any]) -> dict[str, Any]:
    source = payload if isinstance(payload, dict) else {}
    def _optional_numeric(keys: list[str], fallback: Any = None) -> float | None:
        raw = _payload_find_value(source, keys, fallback)
        if raw is None:
            return None
        text = str(raw).strip()
        if not text:
            return None
        return round(_safe_float(raw), 2)

    accounting_date = _normalize_ymd_date(
        _payload_find_value(source, ["accounting_date", "Accounting date", "voucher_date", "date"], "")
    )
    month_bucket = str(source.get("month_bucket") or _month_bucket(accounting_date)).strip()
    fy_value = _normalize_financial_year_label(
        source.get("financial_year")
        or source.get("tax_year")
        or _fy_from_date(accounting_date)
    )
    if not fy_value and month_bucket:
        fy_value = _normalize_financial_year_label(_fy_from_date(month_bucket))
    invoice_no = str(
        _payload_find_value(
            source,
            [
                "invoice_no",
                "Invoice no",
                "ref_no",
                "Ref No",
                "voucher_no",
                "Voucher Number",
            ],
            "",
        )
        or ""
    ).strip()
    return {
        "record_key": str(source.get("record_key") or "").strip(),
        "voucher_key": str(source.get("voucher_key") or "").strip(),
        "branch": str(source.get("branch") or "").strip(),
        "accounting_date": accounting_date,
        "voucher_type": str(_payload_find_value(source, ["voucher_type", "vch_type", "Voucher type"], "") or "").strip(),
        "voucher_no": str(_payload_find_value(source, ["voucher_no", "vch_no", "Voucher Number"], "") or "").strip(),
        "ref_type": str(_payload_find_value(source, ["ref_type", "Ref Type"], "") or "").strip(),
        "ref_no": str(_payload_find_value(source, ["ref_no", "Ref No"], "") or "").strip(),
        "party_name": str(_payload_find_value(source, ["party_name", "Party name"], "") or "").strip(),
        "tds_ledger_name": str(_payload_find_value(source, ["tds_ledger_name", "TDS Ledger name"], "") or "").strip(),
        "invoice_no": invoice_no,
        "expense_tag": str(_payload_find_value(source, ["expense_tag", "Expense Tag"], "") or "").strip(),
        "remarks": str(_payload_find_value(source, ["remarks", "Remarks"], "") or "").strip(),
        "financial_year": fy_value,
        "month_bucket": month_bucket,
        "month_label": str(source.get("month_label") or _month_label(month_bucket)).strip(),
        "manual_voucher_type": str(
            _payload_find_value(
                source,
                ["manual_voucher_type", "manual voucher type", "selected_voucher_type", "selected voucher type", "Vch Type"],
                "",
            )
            or ""
        ).strip(),
        "manual_voucher_no": str(
            _payload_find_value(
                source,
                ["manual_voucher_no", "manual voucher no", "selected_voucher_no", "selected voucher no", "Vch No"],
                "",
            )
            or ""
        ).strip(),
        "transaction_map": str(
            _payload_find_value(source, ["transaction_map", "Transaction Map", "transaction map", "transaction_mapping"], "")
            or ""
        ).strip(),
        "mapped_nature_of_expense": str(
            _payload_find_value(
                source,
                ["mapped_nature_of_expense", "mapped nature of expense", "nature_of_transaction_ledger_name", "Nature / Ledger Name"],
                "",
            )
            or ""
        ).strip(),
        "mapped_taxable_value": _optional_numeric(
            ["mapped_taxable_value", "mapped taxable value", "taxable_value", "Taxable Value"],
            None,
        ),
        "mapped_gst_total": _optional_numeric(
            ["mapped_gst_total", "mapped gst total", "gst_total", "GST Total"],
            None,
        ),
        "mapped_invoice_value": _optional_numeric(
            ["mapped_invoice_value", "mapped invoice value", "invoice_value", "Invoice Value"],
            None,
        ),
        "without_expense_action": str(source.get("without_expense_action") or source.get("action") or "").strip(),
    }


def _accounted_without_expense_tag_record_key(payload: dict[str, Any]) -> str:
    explicit = _truncate_record_key(payload.get("record_key"), max_length=128)
    if explicit:
        return explicit
    source = _normalize_accounted_without_expense_tag_payload(payload)
    identity_parts = [
        source.get("voucher_key"),
        source.get("voucher_type"),
        source.get("voucher_no"),
        source.get("ref_type"),
        source.get("ref_no"),
        source.get("party_name"),
        source.get("tds_ledger_name"),
        source.get("invoice_no"),
    ]
    normalized = "|".join(_normalize_key(part) for part in identity_parts if _normalize_key(part))
    digest = sha1(normalized.encode("utf-8")).hexdigest()[:12] if normalized else "empty"
    base_key = f"TDS-ACCOUNTED-WOEXP|{digest}|{normalized}" if normalized else f"TDS-ACCOUNTED-WOEXP|{digest}"
    return _truncate_record_key(base_key, max_length=128)


def _load_accounted_without_expense_tag_index(
    db: Session,
    company_id: int,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == "tds_accounted_without_expense_tag",
            TdsRecord.status != "deleted",
        )
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .all()
    )
    by_record_key: dict[str, dict[str, Any]] = {}
    by_voucher_key: dict[str, dict[str, Any]] = {}
    for record_key, payload in rows:
        normalized = _normalize_accounted_without_expense_tag_payload(dict(payload or {}))
        resolved_key = _accounted_without_expense_tag_record_key(
            {**normalized, "record_key": str(record_key or normalized.get("record_key") or "").strip()}
        )
        if not resolved_key:
            continue
        normalized["record_key"] = resolved_key
        canonical_key = _normalize_key(resolved_key)
        if canonical_key and canonical_key not in by_record_key:
            by_record_key[canonical_key] = normalized
        voucher_key = _normalize_key(normalized.get("voucher_key"))
        if voucher_key and voucher_key not in by_voucher_key:
            by_voucher_key[voucher_key] = normalized
    return by_record_key, by_voucher_key


def _find_record(db: Session, company_id: int, record_type: str, record_key: str) -> TdsRecord | None:
    return (
        db.query(TdsRecord)
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == record_type,
            TdsRecord.record_key == record_key,
        )
        .first()
    )


def _find_records_by_keys(db: Session, company_id: int, record_type: str, record_keys: list[str]) -> dict[str, TdsRecord]:
    cleaned_keys = [str(key).strip() for key in record_keys if str(key).strip()]
    if not cleaned_keys:
        return {}
    unique_keys = list(dict.fromkeys(cleaned_keys))
    mapped: dict[str, TdsRecord] = {}
    for start in range(0, len(unique_keys), FIND_RECORDS_BY_KEYS_CHUNK_SIZE):
        chunk = unique_keys[start:start + FIND_RECORDS_BY_KEYS_CHUNK_SIZE]
        rows = (
            db.query(TdsRecord)
            .filter(
                TdsRecord.company_id == company_id,
                TdsRecord.record_type == record_type,
                TdsRecord.record_key.in_(chunk),
            )
            .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
            .all()
        )
        for row in rows:
            key = str(row.record_key or "").strip()
            if key and key not in mapped:
                mapped[key] = row
    return mapped


def _upsert_record(db: Session, company_id: int, data: TdsUpsert) -> TdsRecord:
    cache_sensitive_record_types = {
        "ledger_entry",
        "transaction",
        "tds_working",
        "chart_of_accounts",
        "tds_payable_ledger_mapping",
        "tds_accounted_without_expense_tag",
    }
    existing = _find_record(db, company_id, data.record_type, data.record_key)
    if existing:
        if existing.locked:
            raise HTTPException(status_code=409, detail="Record is locked and cannot be modified")
        existing.payload = data.payload
        existing.amount = data.amount
        existing.notes = data.notes
        existing.status = data.status
        existing.updated_at = datetime.utcnow()
        if data.record_type in cache_sensitive_record_types:
            _clear_accounted_caches(company_id)
        return existing

    row = TdsRecord(
        company_id=company_id,
        record_type=data.record_type,
        record_key=data.record_key,
        payload=data.payload,
        amount=data.amount,
        notes=data.notes,
        status=data.status,
    )
    db.add(row)
    if data.record_type in cache_sensitive_record_types:
        _clear_accounted_caches(company_id)
    return row


def _utc_now_iso() -> str:
    return datetime.utcnow().isoformat()


def _coerce_iso_datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value
    raw = str(value or "").strip()
    if not raw:
        return datetime.min
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        return datetime.min


def _cleanup_validation_jobs_locked() -> None:
    cutoff = datetime.utcnow() - timedelta(seconds=VALIDATION_JOB_TTL_SECONDS)
    stale_ids = [
        job_id
        for job_id, payload in VALIDATION_JOBS.items()
        if _coerce_iso_datetime(payload.get("updated_at")) < cutoff
    ]
    for job_id in stale_ids:
        VALIDATION_JOBS.pop(job_id, None)
    if len(VALIDATION_JOBS) <= VALIDATION_JOB_MAX_ENTRIES:
        return
    ordered = sorted(
        VALIDATION_JOBS.items(),
        key=lambda item: _coerce_iso_datetime(item[1].get("updated_at")),
    )
    overflow = len(VALIDATION_JOBS) - VALIDATION_JOB_MAX_ENTRIES
    for job_id, _payload in ordered[:overflow]:
        VALIDATION_JOBS.pop(job_id, None)


def _create_validation_job(
    job_id: str,
    company_id: int,
    ingestion_type: str,
    file_name: str,
) -> dict[str, Any]:
    now = _utc_now_iso()
    payload = {
        "job_id": job_id,
        "company_id": int(company_id),
        "ingestion_type": str(ingestion_type or "").strip(),
        "file_name": str(file_name or "").strip() or "unknown",
        "status": "queued",
        "stage": "queued",
        "progress_percent": 0,
        "message": "Queued for validation",
        "processed_rows": 0,
        "total_rows": 0,
        "result": None,
        "error": "",
        "created_at": now,
        "updated_at": now,
    }
    with VALIDATION_JOB_LOCK:
        VALIDATION_JOBS[job_id] = payload
        _cleanup_validation_jobs_locked()
    return payload


def _update_validation_job(
    job_id: str,
    *,
    status: str | None = None,
    stage: str | None = None,
    progress_percent: int | None = None,
    message: str | None = None,
    processed_rows: int | None = None,
    total_rows: int | None = None,
    result: dict[str, Any] | None = None,
    error: str | None = None,
) -> None:
    with VALIDATION_JOB_LOCK:
        payload = VALIDATION_JOBS.get(job_id)
        if not payload:
            return
        if status is not None:
            payload["status"] = str(status)
        if stage is not None:
            payload["stage"] = str(stage)
        if progress_percent is not None:
            normalized_percent = int(max(0, min(100, progress_percent)))
            payload["progress_percent"] = normalized_percent
        if message is not None:
            payload["message"] = str(message)
        if processed_rows is not None:
            payload["processed_rows"] = max(0, int(processed_rows))
        if total_rows is not None:
            payload["total_rows"] = max(0, int(total_rows))
        if result is not None:
            payload["result"] = result
        if error is not None:
            payload["error"] = str(error)
        payload["updated_at"] = _utc_now_iso()
        _cleanup_validation_jobs_locked()


def _serialize_validation_job(payload: dict[str, Any], include_result: bool = False) -> dict[str, Any]:
    out = {
        "job_id": str(payload.get("job_id") or ""),
        "company_id": int(payload.get("company_id") or 0),
        "ingestion_type": str(payload.get("ingestion_type") or ""),
        "file_name": str(payload.get("file_name") or ""),
        "status": str(payload.get("status") or "unknown"),
        "stage": str(payload.get("stage") or ""),
        "progress_percent": int(payload.get("progress_percent") or 0),
        "message": str(payload.get("message") or ""),
        "processed_rows": int(payload.get("processed_rows") or 0),
        "total_rows": int(payload.get("total_rows") or 0),
        "error": str(payload.get("error") or ""),
        "created_at": str(payload.get("created_at") or ""),
        "updated_at": str(payload.get("updated_at") or ""),
    }
    if include_result and payload.get("result") is not None:
        out["result"] = _compact_validation_result_payload(payload.get("result"))
    return out


def _get_validation_job(job_id: str) -> dict[str, Any] | None:
    lookup = str(job_id or "").strip()
    if not lookup:
        return None
    with VALIDATION_JOB_LOCK:
        payload = VALIDATION_JOBS.get(lookup)
        if not payload:
            return None
        return dict(payload)


def _compact_validation_result_payload(result_payload: Any) -> Any:
    if not isinstance(result_payload, dict):
        return result_payload
    payload = dict(result_payload)
    preview_rows = payload.get("preview_rows")
    errors = payload.get("errors")
    ignored_rows = payload.get("ignored_rows")
    preview_list = list(preview_rows) if isinstance(preview_rows, list) else []
    errors_list = list(errors) if isinstance(errors, list) else []
    ignored_list = list(ignored_rows) if isinstance(ignored_rows, list) else []

    preview_total_rows = len(preview_list)
    errors_total_rows = len(errors_list)
    ignored_total_rows = len(ignored_list)
    preview_returned_rows = min(preview_total_rows, VALIDATION_INLINE_PREVIEW_MAX_ROWS)
    errors_returned_rows = min(errors_total_rows, VALIDATION_INLINE_ERRORS_MAX_ROWS)
    ignored_returned_rows = min(ignored_total_rows, VALIDATION_INLINE_IGNORED_MAX_ROWS)

    payload["preview_rows"] = preview_list[:preview_returned_rows]
    payload["errors"] = errors_list[:errors_returned_rows]
    payload["ignored_rows"] = ignored_list[:ignored_returned_rows]
    payload["preview_total_rows"] = preview_total_rows
    payload["errors_total_rows"] = errors_total_rows
    payload["ignored_total_rows"] = ignored_total_rows
    payload["preview_returned_rows"] = preview_returned_rows
    payload["errors_returned_rows"] = errors_returned_rows
    payload["ignored_returned_rows"] = ignored_returned_rows
    payload["preview_truncated"] = preview_total_rows > preview_returned_rows
    payload["errors_truncated"] = errors_total_rows > errors_returned_rows
    payload["ignored_truncated"] = ignored_total_rows > ignored_returned_rows
    return payload


def _validation_rows_from_job_or_404(
    *,
    company_id: int,
    ingestion_type: str,
    validation_job_id: str,
) -> list[dict[str, Any]]:
    lookup_id = str(validation_job_id or "").strip()
    if not lookup_id:
        raise HTTPException(status_code=400, detail="validation_job_id is required.")
    payload = _get_validation_job(lookup_id)
    if not payload:
        raise HTTPException(status_code=404, detail="Validation job not found.")
    if int(payload.get("company_id") or 0) != int(company_id):
        raise HTTPException(status_code=404, detail="Validation job not found.")
    payload_ingestion = str(payload.get("ingestion_type") or "").strip()
    if payload_ingestion != str(ingestion_type or "").strip():
        raise HTTPException(status_code=404, detail="Validation job not found.")
    status = str(payload.get("status") or "").strip().lower()
    if status != "completed":
        raise HTTPException(status_code=409, detail="Validation job is not completed yet.")
    result = payload.get("result")
    if not isinstance(result, dict):
        raise HTTPException(status_code=409, detail="Validation result is not available.")
    rows = result.get("preview_rows")
    if not isinstance(rows, list):
        raise HTTPException(status_code=409, detail="Validation rows are not available.")
    return [dict(row or {}) for row in rows]


def _parse_preview_filters(filters_json: str) -> dict[str, list[str]]:
    text = str(filters_json or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid filters payload.") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="Invalid filters payload.")
    out: dict[str, list[str]] = {}
    for raw_key, raw_values in parsed.items():
        key = str(raw_key or "").strip()
        if not key:
            continue
        values: list[str] = []
        if isinstance(raw_values, list):
            values = [str(item or "").strip() for item in raw_values if str(item or "").strip()]
        elif raw_values is not None:
            single = str(raw_values).strip()
            if single:
                values = [single]
        if values:
            out[key] = values
    return out


def _filter_and_page_validation_rows(
    rows: list[dict[str, Any]],
    *,
    search: str = "",
    filters: dict[str, list[str]] | None = None,
    sort_by: str = "",
    sort_dir: str = "asc",
    page: int = 1,
    page_size: int = 200,
) -> dict[str, Any]:
    query = str(search or "").strip().lower()
    selected_filters = filters or {}
    filtered_rows: list[dict[str, Any]] = []
    for row in rows:
        payload = dict(row or {})
        if query:
            haystack = json.dumps(payload, ensure_ascii=False, default=str).lower()
            if query not in haystack:
                continue
        matched = True
        for key, selected_values in selected_filters.items():
            if not selected_values:
                continue
            row_value = str(payload.get(key, "") or "").strip()
            if row_value not in selected_values:
                matched = False
                break
        if matched:
            filtered_rows.append(payload)

    sort_key = str(sort_by or "").strip()
    if sort_key:
        reverse = str(sort_dir or "").strip().lower() == "desc"
        filtered_rows.sort(
            key=lambda item: str(item.get(sort_key, "") or ""),
            reverse=reverse,
        )

    safe_page_size = max(25, min(1000, int(page_size or 200)))
    safe_page = max(1, int(page or 1))
    total = len(filtered_rows)
    start = (safe_page - 1) * safe_page_size
    if start >= total and total > 0:
        safe_page = max(1, math.ceil(total / safe_page_size))
        start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size
    paged_rows = filtered_rows[start:end]
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "rows": paged_rows,
        "has_more": end < total,
    }


def _safe_float(value: Any, fallback: float = 0.0) -> float:
    if value is None:
        return fallback
    if isinstance(value, (int, float, Decimal)):
        try:
            return float(value)
        except (TypeError, ValueError):
            return fallback
    text = str(value).strip()
    if not text:
        return fallback
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative = True
        text = text[1:-1].strip()
    text = text.replace(",", "")
    text = re.sub(r"[\u20B9\s]", "", text)
    text = re.sub(r"(?i)\b(rs\.?|inr)\b", "", text)
    if text.endswith("-"):
        negative = True
        text = text[:-1]
    if text.startswith("-"):
        negative = True
        text = text[1:]
    text = text.strip()
    if not text:
        return fallback
    try:
        parsed = float(text)
    except (TypeError, ValueError):
        return fallback
    return -parsed if negative else parsed


def _payload_as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return {}
        try:
            parsed = json.loads(text)
            return dict(parsed) if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _json_safe(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    return value


def _sanitize_excel_text(value: str) -> str:
    cleaned = EXCEL_ILLEGAL_CHARACTERS_RE.sub("", str(value))
    if len(cleaned) > EXCEL_MAX_CELL_CHARACTERS:
        return cleaned[:EXCEL_MAX_CELL_CHARACTERS]
    return cleaned


def _coerce_export_cell_value(value: Any, *, for_excel: bool = False) -> Any:
    normalized = _json_safe(value)
    if normalized is None:
        return ""
    if isinstance(normalized, float) and (math.isnan(normalized) or math.isinf(normalized)):
        return ""
    if isinstance(normalized, (dict, list, tuple, set)):
        normalized = json.dumps(normalized, ensure_ascii=False, default=_json_safe)
    if isinstance(normalized, (bytes, bytearray, memoryview)):
        normalized = bytes(normalized).decode("utf-8", errors="replace")
    if for_excel and isinstance(normalized, str):
        return _sanitize_excel_text(normalized)
    return normalized


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _normalize_pan(value: Any) -> str:
    return str(value or "").strip().upper()


def _is_valid_pan(value: str) -> bool:
    return bool(PAN_REGEX.match(value))


def _has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, tuple, set, dict)):
        return bool(value)
    return True


def _canonical_field_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _payload_find_value(payload: dict[str, Any], aliases: list[str], fallback: Any = None) -> Any:
    if not isinstance(payload, dict):
        return fallback
    if not aliases:
        return fallback
    # Exact key match first.
    for alias in aliases:
        if alias in payload and _has_value(payload.get(alias)):
            return payload.get(alias)

    lower_lookup: dict[str, Any] = {}
    canonical_lookup: dict[str, Any] = {}
    for key, value in payload.items():
        if not _has_value(value):
            continue
        key_text = str(key or "").strip()
        if not key_text:
            continue
        lower_lookup.setdefault(key_text.lower(), value)
        canonical_lookup.setdefault(_canonical_field_key(key_text), value)

    for alias in aliases:
        alias_text = str(alias or "").strip()
        if not alias_text:
            continue
        lower_alias = alias_text.lower()
        if lower_alias in lower_lookup:
            return lower_lookup[lower_alias]
        canonical_alias = _canonical_field_key(alias_text)
        if canonical_alias and canonical_alias in canonical_lookup:
            return canonical_lookup[canonical_alias]

    # Last resort: fuzzy token containment to support unknown book column variants.
    for alias in aliases:
        canonical_alias = _canonical_field_key(alias)
        if not canonical_alias:
            continue
        for key, value in payload.items():
            if not _has_value(value):
                continue
            canonical_key = _canonical_field_key(key)
            if not canonical_key:
                continue
            if canonical_alias in canonical_key or canonical_key in canonical_alias:
                return value

    return fallback


def _payload_find_value_strict(payload: dict[str, Any], aliases: list[str], fallback: Any = None) -> Any:
    if not isinstance(payload, dict):
        return fallback
    if not aliases:
        return fallback
    for alias in aliases:
        if alias in payload and _has_value(payload.get(alias)):
            return payload.get(alias)

    lower_lookup: dict[str, Any] = {}
    canonical_lookup: dict[str, Any] = {}
    for key, value in payload.items():
        if not _has_value(value):
            continue
        key_text = str(key or "").strip()
        if not key_text:
            continue
        lower_lookup.setdefault(key_text.lower(), value)
        canonical_lookup.setdefault(_canonical_field_key(key_text), value)

    for alias in aliases:
        alias_text = str(alias or "").strip()
        if not alias_text:
            continue
        lower_alias = alias_text.lower()
        if lower_alias in lower_lookup:
            return lower_lookup[lower_alias]
        canonical_alias = _canonical_field_key(alias_text)
        if canonical_alias and canonical_alias in canonical_lookup:
            return canonical_lookup[canonical_alias]
    return fallback


def _payload_find_value_preserve_blank(payload: dict[str, Any], aliases: list[str], fallback: Any = None) -> Any:
    """Resolve payload value by alias without discarding explicit blank cells."""
    if not isinstance(payload, dict):
        return fallback
    if not aliases:
        return fallback

    # Exact key match first, preserving blank values.
    for alias in aliases:
        if alias in payload:
            return payload.get(alias)

    lower_lookup: dict[str, Any] = {}
    canonical_lookup: dict[str, Any] = {}
    for key, value in payload.items():
        key_text = str(key or "").strip()
        if not key_text:
            continue
        lower_lookup.setdefault(key_text.lower(), value)
        canonical_lookup.setdefault(_canonical_field_key(key_text), value)

    for alias in aliases:
        alias_text = str(alias or "").strip()
        if not alias_text:
            continue
        lower_alias = alias_text.lower()
        if lower_alias in lower_lookup:
            return lower_lookup[lower_alias]
        canonical_alias = _canonical_field_key(alias_text)
        if canonical_alias and canonical_alias in canonical_lookup:
            return canonical_lookup[canonical_alias]

    return fallback


def _payload_all_text(payload: dict[str, Any]) -> str:
    if not isinstance(payload, dict):
        return ""
    fragments: list[str] = []
    for key, value in payload.items():
        if value is None:
            continue
        if isinstance(value, (dict, list, tuple, set)):
            continue
        text = str(value).strip()
        if not text:
            continue
        # Skip obvious numeric-only values to reduce false positives in keyword matching.
        if re.fullmatch(r"[0-9.,\-]+", text):
            continue
        fragments.append(f"{key}:{text}")
    return " ".join(fragments).lower()


def _is_valid_financial_year(value: str) -> bool:
    if not FINANCIAL_YEAR_REGEX.match(value):
        return False
    try:
        start_year = int(value[:4])
        end_two_digits = int(value[-2:])
    except Exception:
        return False
    return end_two_digits == ((start_year + 1) % 100)


def _normalize_lnd_validation_status(value: Any) -> str:
    candidate = str(value or "").strip().lower()
    if candidate not in {"pending", "valid", "invalid", "processing"}:
        return "pending"
    return candidate


def _require_lower_no_deduction_write_access(user: LocalAuthUser) -> None:
    role = str(getattr(user, "role", "") or "").strip().lower()
    if role in LOWER_NO_DEDUCTION_WRITE_ROLES:
        return
    raise HTTPException(status_code=403, detail="Insufficient permissions for lower/no deduction write actions")


def _require_computation_action_access(user: LocalAuthUser, action: str) -> None:
    role = str(getattr(user, "role", "") or "").strip().lower()
    if not role:
        return
    normalized_action = str(action or "").strip().lower()
    if normalized_action in {"approve", "reject"}:
        if role in COMPUTATION_APPROVAL_ROLES:
            return
        raise HTTPException(status_code=403, detail="Insufficient permissions to approve/reject computed transactions")
    if role in COMPUTATION_WRITE_ROLES:
        return
    raise HTTPException(status_code=403, detail="Insufficient permissions for computation actions")


def _derive_lnd_validity_status(financial_year: str) -> str:
    try:
        fy_start = int(str(financial_year).split("-", 1)[0])
    except Exception:
        return "unknown"
    now = datetime.utcnow()
    current_fy_start = now.year if now.month >= 4 else now.year - 1
    if fy_start == current_fy_start:
        return "active"
    if fy_start < current_fy_start:
        return "expired"
    return "unknown"


def _build_deductee_lookup(db: Session, entity_id: int) -> dict[str, Any]:
    rows = _list_records(db, entity_id, "deductee_master")
    by_id: dict[int, dict[str, Any]] = {}
    by_pan: dict[str, dict[str, Any]] = {}
    by_name: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        payload = _payload_as_dict(row.payload)
        name = str(payload.get("name") or payload.get("deductee_name") or "").strip()
        pan = _normalize_pan(payload.get("pan"))
        if not name or not pan:
            continue
        entry = {"id": int(row.id), "name": name, "pan": pan}
        by_id[int(row.id)] = entry
        by_pan[pan] = entry
        by_name.setdefault(_normalize_key(name), []).append(entry)
    return {"by_id": by_id, "by_pan": by_pan, "by_name": by_name}


def _resolve_deductee_for_lnd(
    deductee_lookup: dict[str, Any],
    deductee_id: Any,
    name: Any,
    pan: Any,
) -> tuple[dict[str, Any] | None, list[str]]:
    errors: list[str] = []
    normalized_name = str(name or "").strip()
    normalized_pan = _normalize_pan(pan)
    candidate_id = int(deductee_id) if str(deductee_id or "").isdigit() else None

    by_id = deductee_lookup.get("by_id") or {}
    by_pan = deductee_lookup.get("by_pan") or {}
    by_name = deductee_lookup.get("by_name") or {}

    if candidate_id:
        matched = by_id.get(candidate_id)
        if not matched:
            return None, ["Deductee not found in master"]
        if normalized_pan and normalized_pan != matched["pan"]:
            errors.append("PAN does not match selected deductee")
        if normalized_name and _normalize_key(normalized_name) != _normalize_key(matched["name"]):
            errors.append("Deductee name does not match selected deductee")
        return matched, errors

    if normalized_pan:
        matched = by_pan.get(normalized_pan)
        if not matched:
            return None, ["Deductee not found in master"]
        if normalized_name and _normalize_key(normalized_name) != _normalize_key(matched["name"]):
            errors.append("Deductee name does not match PAN in master")
        return matched, errors

    if normalized_name:
        candidates = by_name.get(_normalize_key(normalized_name), [])
        if not candidates:
            return None, ["Deductee not found in master"]
        if len(candidates) > 1:
            return None, ["Multiple deductees found for name. Provide PAN or deductee ID"]
        return candidates[0], errors

    return None, ["Deductee name/PAN is required"]


def _serialize_lnd_row(row: LowerNoDeduction, deductee_lookup: dict[str, Any] | None = None) -> dict[str, Any]:
    name = ""
    pan = str(row.pan or "")
    if deductee_lookup:
        by_id = deductee_lookup.get("by_id") or {}
        if row.deductee_id in by_id:
            name = str((by_id[row.deductee_id] or {}).get("name") or "")
            pan = str((by_id[row.deductee_id] or {}).get("pan") or pan)
    return {
        "id": row.id,
        "entity_id": row.entity_id,
        "deductee_id": row.deductee_id,
        "deductee_name": name,
        "pan": pan,
        "financial_year": row.financial_year,
        "certificate_number": row.certificate_number,
        "validation_status": row.validation_status,
        "validity_status": row.validity_status,
        "remarks": row.remarks or "",
        "created_by": row.created_by,
        "updated_by": row.updated_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _lnd_audit_values(
    *,
    row_id: int | None,
    entity_id: int,
    deductee_id: int,
    deductee_name: str,
    pan: str,
    financial_year: str,
    certificate_number: str,
    validation_status: str,
    validity_status: str,
    remarks: str,
) -> dict[str, Any]:
    return {
        "id": int(row_id or 0),
        "entity_id": int(entity_id),
        "deductee_id": int(deductee_id or 0),
        "deductee_name": str(deductee_name or ""),
        "pan": str(pan or ""),
        "financial_year": str(financial_year or ""),
        "certificate_number": str(certificate_number or ""),
        "validation_status": str(validation_status or "pending"),
        "validity_status": str(validity_status or "unknown"),
        "remarks": str(remarks or ""),
    }


def _normalize_lnd_row_payload(
    source: dict[str, Any],
    deductee_lookup: dict[str, Any],
) -> tuple[dict[str, Any], list[str]]:
    normalized: dict[str, Any] = {}
    errors: list[str] = []

    matched_deductee, deductee_errors = _resolve_deductee_for_lnd(
        deductee_lookup=deductee_lookup,
        deductee_id=source.get("deductee_id"),
        name=source.get("deductee_name") or source.get("Deductee Name"),
        pan=source.get("pan") or source.get("PAN"),
    )
    errors.extend(deductee_errors)
    if matched_deductee:
        normalized["deductee_id"] = int(matched_deductee["id"])
        normalized["deductee_name"] = str(matched_deductee["name"])
        normalized["pan"] = str(matched_deductee["pan"])
    else:
        normalized["deductee_id"] = 0
        normalized["deductee_name"] = str(source.get("deductee_name") or source.get("Deductee Name") or "").strip()
        normalized["pan"] = _normalize_pan(source.get("pan") or source.get("PAN"))

    financial_year = str(source.get("financial_year") or source.get("Financial Year") or "").strip()
    certificate_number = str(source.get("certificate_number") or source.get("Certificate Number") or "").strip()
    validation_status = _normalize_lnd_validation_status(source.get("validation_status"))
    remarks = str(source.get("remarks") or "").strip()

    if not normalized["pan"] or not _is_valid_pan(normalized["pan"]):
        errors.append("Invalid PAN format")
    if not financial_year or not _is_valid_financial_year(financial_year):
        errors.append("Financial year must be in YYYY-YY format")
    if not certificate_number:
        errors.append("Certificate number is required")

    normalized["financial_year"] = financial_year
    normalized["certificate_number"] = certificate_number
    normalized["validation_status"] = validation_status if not errors else "invalid"
    normalized["validity_status"] = _derive_lnd_validity_status(financial_year)
    normalized["remarks"] = remarks if not errors else "; ".join(errors)
    return normalized, errors


def _user_actor(user: LocalAuthUser) -> str:
    return str(
        getattr(user, "email", None)
        or getattr(user, "username", None)
        or getattr(user, "user_id", None)
        or getattr(user, "id", None)
        or "system"
    )


def _append_mapping_audit(payload: dict[str, Any], event: str, actor: str, details: dict[str, Any]) -> dict[str, Any]:
    history = list(payload.get("mapping_audit") or [])
    history.append(
        {
            "event": event,
            "actor": actor,
            "at": datetime.utcnow().isoformat(),
            "details": details,
        }
    )
    return {**payload, "mapping_audit": history}


def _append_challan_audit(payload: dict[str, Any], event: str, actor: str, details: dict[str, Any]) -> dict[str, Any]:
    history = list(payload.get("challan_audit") or [])
    history.append(
        {
            "event": event,
            "actor": actor,
            "at": datetime.utcnow().isoformat(),
            "details": details,
        }
    )
    return {**payload, "challan_audit": history}


def _append_approval_audit(payload: dict[str, Any], event: str, actor: str, details: dict[str, Any]) -> dict[str, Any]:
    history = list(payload.get("approval_audit") or [])
    history.append(
        {
            "event": event,
            "actor": actor,
            "at": datetime.utcnow().isoformat(),
            "details": details,
        }
    )
    return {**payload, "approval_audit": history}


def _default_reportable_value(payload: dict[str, Any]) -> float:
    books = _safe_float(payload.get("books_tds"))
    applicable = _safe_float(payload.get("applicable_tds"), _safe_float(payload.get("calculated_tds")))
    return round(max(books, applicable), 2)


def _approval_row(tx: TdsRecord) -> dict[str, Any]:
    payload = tx.payload or {}
    default_value = _default_reportable_value(payload)
    selected = _safe_float(payload.get("selected_reportable_value"), default_value)
    approval_status = str(payload.get("approval_status") or ("approved" if tx.approved else "pending"))
    is_override = bool(payload.get("is_override"))
    return {
        "transaction_key": tx.record_key,
        "pan": _normalize_pan(payload.get("vendor_pan") or payload.get("pan")),
        "section": str(payload.get("section") or "UNMAPPED"),
        "vendor": str(payload.get("vendor_name") or payload.get("vendor_code") or payload.get("vendor_key") or ""),
        "books_tds": round(_safe_float(payload.get("books_tds")), 2),
        "applicable_tds": round(_safe_float(payload.get("applicable_tds"), _safe_float(payload.get("calculated_tds"))), 2),
        "default_reportable_value": default_value,
        "selected_reportable_value": round(selected, 2),
        "approval_level": str(payload.get("approval_level") or ""),
        "approval_status": "locked" if tx.locked else approval_status,
        "override_reason": str(payload.get("override_reason") or ""),
        "is_override": is_override,
        "approved": bool(tx.approved),
        "locked": bool(tx.locked),
        "approved_by": str(payload.get("approved_by") or ""),
        "approved_at": str(payload.get("approved_at") or ""),
        "audit": payload.get("approval_audit") or [],
    }


def _normalize_quarter(value: Any) -> str:
    q = str(value or "").strip().upper()
    return q.replace(" ", "")


def _fiscal_quarter_from_month(month: int) -> str:
    if 4 <= month <= 6:
        return "Q1"
    if 7 <= month <= 9:
        return "Q2"
    if 10 <= month <= 12:
        return "Q3"
    if 1 <= month <= 3:
        return "Q4"
    return ""


def _accounting_quarter(value: Any, month_bucket: Any = "") -> str:
    parsed = _parse_flexible_date(value)
    if parsed:
        return _fiscal_quarter_from_month(parsed.month)
    bucket = str(month_bucket or "").strip()
    if re.match(r"^\d{4}-\d{2}$", bucket):
        try:
            return _fiscal_quarter_from_month(int(bucket[5:7]))
        except ValueError:
            return ""
    return ""


def _append_adjustment_audit(payload: dict[str, Any], event: str, actor: str, details: dict[str, Any]) -> dict[str, Any]:
    history = list(payload.get("adjustment_audit") or [])
    history.append(
        {
            "event": event,
            "actor": actor,
            "at": datetime.utcnow().isoformat(),
            "details": details,
        }
    )
    return {**payload, "adjustment_audit": history}


def _adjustment_records(db: Session, company_id: int) -> list[TdsRecord]:
    return _list_records(db, company_id, "adjustment_entry")


def _adjustment_rows(records: list[TdsRecord], filters: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    filters = filters or {}
    rows: list[dict[str, Any]] = []
    for row in records:
        p = row.payload or {}
        item = {
            "record_key": row.record_key,
            "quarter": _normalize_quarter(p.get("quarter")),
            "pan": _normalize_pan(p.get("pan")),
            "vendor": str(p.get("vendor") or ""),
            "section": str(p.get("section") or ""),
            "adjustment_amount": round(_safe_float(p.get("adjustment_amount", row.amount)), 2),
            "reason": str(p.get("reason") or ""),
            "remarks": str(p.get("remarks") or ""),
            "status": str(p.get("status") or "saved"),
            "adjustment_type": str(p.get("adjustment_type") or "manual"),
            "created_by": str(p.get("created_by") or ""),
            "updated_by": str(p.get("updated_by") or ""),
            "approved_by": str(p.get("approved_by") or ""),
            "approved_at": str(p.get("approved_at") or ""),
            "finalized_by": str(p.get("finalized_by") or ""),
            "finalized_at": str(p.get("finalized_at") or ""),
            "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            "audit": p.get("adjustment_audit") or [],
        }
        if filters.get("quarter") and _normalize_quarter(filters["quarter"]) != item["quarter"]:
            continue
        if filters.get("pan") and _normalize_key(filters["pan"]) not in _normalize_key(item["pan"]):
            continue
        if filters.get("vendor") and _normalize_key(filters["vendor"]) not in _normalize_key(item["vendor"]):
            continue
        if filters.get("section") and _normalize_key(filters["section"]) != _normalize_key(item["section"]):
            continue
        if filters.get("status") and _normalize_key(filters["status"]) != _normalize_key(item["status"]):
            continue
        if filters.get("adjustment_type") and _normalize_key(filters["adjustment_type"]) != _normalize_key(item["adjustment_type"]):
            continue
        rows.append(item)
    return rows


def _adjustment_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    debit = round(sum(x["adjustment_amount"] for x in rows if _safe_float(x["adjustment_amount"]) > 0), 2)
    credit = round(abs(sum(x["adjustment_amount"] for x in rows if _safe_float(x["adjustment_amount"]) < 0)), 2)
    net = round(sum(_safe_float(x["adjustment_amount"]) for x in rows), 2)
    pending = len([x for x in rows if _normalize_key(x["status"]) not in {"finalized"}])
    quarter_totals: dict[str, float] = defaultdict(float)
    for row in rows:
        quarter_totals[row["quarter"]] += _safe_float(row["adjustment_amount"])
    quarter_rows = [
        {"quarter": q, "net_adjustment": round(total, 2), "balanced": abs(total) <= 0.001}
        for q, total in sorted(quarter_totals.items())
    ]
    return {
        "total_debit_adjustment": debit,
        "total_credit_adjustment": credit,
        "net_adjustment": net,
        "balanced": abs(net) <= 0.001,
        "pending_adjustments": pending,
        "quarter_summaries": quarter_rows,
    }


def _approval_snapshot(db: Session, company_id: int, filters: dict[str, Any] | None = None) -> dict[str, Any]:
    filters = filters or {}
    rows: list[dict[str, Any]] = []
    for tx in _list_records(db, company_id, "transaction"):
        row = _approval_row(tx)
        status = str(filters.get("status") or "").strip().lower()
        if filters.get("transaction") and _normalize_key(filters["transaction"]) not in _normalize_key(row["transaction_key"]):
            continue
        if filters.get("pan") and _normalize_key(filters["pan"]) not in _normalize_key(row["pan"]):
            continue
        if filters.get("section") and _normalize_key(filters["section"]) != _normalize_key(row["section"]):
            continue
        if filters.get("vendor") and _normalize_key(filters["vendor"]) not in _normalize_key(row["vendor"]):
            continue
        if filters.get("override_only") and not row["is_override"]:
            continue
        if status and status != "all":
            if status == "locked" and not row["locked"]:
                continue
            elif status == "approved" and (not row["approved"] or row["locked"]):
                continue
            elif status == "pending" and row["approved"]:
                continue
            elif status == "overridden" and not row["is_override"]:
                continue
        rows.append(row)

    summary = {
        "pending_approvals": sum(1 for x in rows if not x["approved"]),
        "approved_values": sum(1 for x in rows if x["approved"] and not x["locked"]),
        "manual_overrides": sum(1 for x in rows if x["is_override"]),
        "locked_records": sum(1 for x in rows if x["locked"]),
        "total_reportable_tds": round(sum(_safe_float(x["selected_reportable_value"]) for x in rows), 2),
    }
    return {"count": len(rows), "rows": rows, "summary": summary}


def _challan_identity(row: TdsRecord) -> dict[str, Any]:
    p = row.payload or {}
    challan_no = str(p.get("challan_no") or row.record_key or "").strip()
    bsr_code = str(p.get("bsr_code") or "").strip()
    deposit_date = str(p.get("deposit_date") or "").strip()
    amount_paid = round(_safe_float(p.get("amount_paid", p.get("amount", row.amount))), 2)
    return {
        "challan_no": challan_no,
        "bsr_code": bsr_code,
        "deposit_date": deposit_date,
        "amount_paid": amount_paid,
        "fingerprint": f"{challan_no}|{bsr_code}|{deposit_date}|{amount_paid:.2f}",
    }


def _challan_utilization(db: Session, company_id: int) -> tuple[dict[str, dict[str, Any]], int]:
    utilization: dict[str, dict[str, Any]] = {}
    transactions = _list_records(db, company_id, "transaction")
    auto_tagged = 0
    for tx in transactions:
        p = tx.payload or {}
        challan_no = str(p.get("challan_no") or "").strip()
        if not challan_no:
            continue
        amount = _safe_float(p.get("calculated_tds"), _safe_float(p.get("books_tds"), _safe_float(p.get("amount"))))
        src = str(p.get("challan_tag_source") or "")
        if src == "auto":
            auto_tagged += 1
        if challan_no not in utilization:
            utilization[challan_no] = {"utilized": 0.0, "transactions": []}
        utilization[challan_no]["utilized"] += amount
        utilization[challan_no]["transactions"].append(
            {
                "transaction_key": tx.record_key,
                "amount": round(amount, 2),
                "vendor": str(p.get("vendor_key") or p.get("vendor_code") or ""),
                "section": str(p.get("section") or ""),
                "source": src or "unknown",
            }
        )
    for key in utilization:
        utilization[key]["utilized"] = round(utilization[key]["utilized"], 2)
    return utilization, auto_tagged


def _sync_challan_from_traces(db: Session, company_id: int, row: dict[str, Any], actor: str) -> str | None:
    challan_no = str(row.get("challan_no") or row.get("voucher_no") or "").strip()
    if not challan_no:
        return None
    bsr_code = str(row.get("bsr_code") or "").strip()
    deposit_date = str(row.get("deposit_date") or row.get("date_of_deposit") or "").strip()
    amount_paid = _safe_float(row.get("challan_amount") or row.get("amount_paid") or row.get("deduction_amount") or row.get("amount"))
    existing = _find_record(db, company_id, "challan", challan_no)
    payload = {
        "challan_no": challan_no,
        "bsr_code": bsr_code,
        "deposit_date": deposit_date,
        "amount_paid": round(amount_paid, 2),
        "source": "traces",
        "status": "active",
        "created_from": "traces_upload",
    }
    if existing:
        existing.payload = _append_challan_audit(
            {
                **(existing.payload or {}),
                **{k: v for k, v in payload.items() if v not in {"", 0.0}},
            },
            "traces_refresh",
            actor,
            {"challan_no": challan_no},
        )
        return "updated"
    _upsert_record(
        db,
        company_id,
        TdsUpsert(
            record_type="challan",
            record_key=challan_no,
            payload=_append_challan_audit(payload, "auto_created_from_traces", actor, {"challan_no": challan_no}),
            amount=amount_paid,
            notes="Auto-created from TRACES ingestion",
        ),
    )
    return "created"


def _is_active_record(row: TdsRecord) -> bool:
    return _normalize_key(row.status) != "deleted"


def _canonical_challan_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _first_non_empty(*values: Any) -> str:
    for value in values:
        text = str(value or "").strip()
        if text:
            return text
    return ""


def _extract_books_payment_challan_candidates(payload: dict[str, Any]) -> list[str]:
    candidates = [
        payload.get("challan_no"),
        payload.get("reference"),
        payload.get("ref_no"),
        payload.get("voucher_no"),
    ]
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in candidates:
        text = str(raw or "").strip()
        if not text:
            continue
        canonical = _canonical_challan_key(text)
        if not canonical or canonical in seen:
            continue
        seen.add(canonical)
        cleaned.append(text)
    return cleaned


def _tds_payable_mapping_index(db: Session, company_id: int) -> dict[str, set[str]]:
    mapped_ledgers: dict[str, set[str]] = {}
    mappings = _list_records(db, company_id, "tds_payable_ledger_mapping", order_desc=False)
    for row in mappings:
        if not _is_active_record(row):
            continue
        normalized = _normalize_tds_payable_ledger_mapping_payload(_payload_as_dict(row.payload))
        if not normalized.get("treat_as_tds_payable"):
            continue
        ledger_key = _normalize_key(normalized.get("ledger_name"))
        if not ledger_key:
            continue
        branch_key = _normalize_key(normalized.get("branch"))
        bucket = mapped_ledgers.setdefault(ledger_key, set())
        bucket.add(branch_key)
    return mapped_ledgers


def _is_tds_payable_ledger_row(payload: dict[str, Any], mapped_ledgers: dict[str, set[str]]) -> bool:
    if not mapped_ledgers:
        return True
    ledger_name = str(
        _payload_find_value(
            payload,
            ["ledger_name", "books_ledger_name", "TDS Ledger name", "tds ledger name", "Ledger name", "Ledger Name"],
            "",
        )
        or ""
    ).strip()
    ledger_key = _normalize_key(ledger_name)
    if not ledger_key:
        return False

    mapping_category = _normalize_ledger_mapping_category(
        _payload_find_value(payload, ["ledger_mapping_category", "ledger mapping category"], "")
    )
    if mapping_category in {"tds_payable", "salary_payable"}:
        return True
    if _as_bool(_payload_find_value(payload, ["treat_as_tds_payable", "treat as tds payable"], False), False):
        return True

    branches = mapped_ledgers.get(ledger_key)
    if branches:
        if "" in branches:
            return True
        branch_key = _normalize_key(_payload_find_value(payload, ["branch", "Branch", "branch_name", "Branch Name"], ""))
        if branch_key in branches:
            return True

    manual_class = _normalize_key(payload.get("manual_classification") or payload.get("entry_type") or payload.get("tagging"))
    auto_class = _normalize_key(_classify_ledger_entry(payload))
    final_class = manual_class or auto_class
    transaction_map = str(_payload_find_value(payload, ["transaction_map", "Transaction Map", "transaction map", "transaction_mapping"], "") or "")
    return _is_probable_tds_payable_ledger_without_mapping(
        ledger_name=ledger_name,
        final_classification=final_class,
        transaction_map=transaction_map,
        narration=str(payload.get("narration") or payload.get("Narration") or ""),
        voucher_type=str(payload.get("voucher_type") or payload.get("Voucher type") or ""),
        entry_type=str(payload.get("entry_type") or payload.get("tagging") or ""),
    )


def _is_payload_in_mapped_tds_payable_scope(payload: dict[str, Any], mapped_ledgers: dict[str, set[str]]) -> bool:
    """When mappings exist, include only explicitly mapped ledger names."""
    if not mapped_ledgers:
        return _is_tds_payable_ledger_row(payload, mapped_ledgers)
    ledger_name = str(
        _payload_find_value(
            payload,
            ["ledger_name", "books_ledger_name", "TDS Ledger name", "tds ledger name", "Ledger name", "Ledger Name"],
            "",
        )
        or ""
    ).strip()
    ledger_key = _normalize_key(ledger_name)
    if not ledger_key:
        return False
    branches = mapped_ledgers.get(ledger_key)
    if not branches:
        return False
    return True


def _build_traces_challan_snapshot(db: Session, company_id: int) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    seen_row_fingerprints: set[str] = set()

    def ingest_row(
        challan_no: Any,
        booking_date: Any,
        bsr_code: Any,
        deduction_amount: Any,
        traces_tds: Any,
        source: str,
        pan: Any = "",
        section: Any = "",
        transaction_date: Any = "",
    ) -> None:
        challan_text = str(challan_no or "").strip()
        canonical_key = _canonical_challan_key(challan_text)
        if not canonical_key:
            return
        row_fingerprint = _row_hash(
            [
                canonical_key,
                _normalize_pan(pan),
                _normalize_key(section),
                _normalize_ymd_date(transaction_date),
                round(_safe_float(deduction_amount), 2),
                round(_safe_float(traces_tds), 2),
            ]
        )
        if row_fingerprint in seen_row_fingerprints:
            return
        seen_row_fingerprints.add(row_fingerprint)
        bucket = grouped.setdefault(
            canonical_key,
            {
                "_canonical_key": canonical_key,
                "challan_no": challan_text,
                "booking_date": "",
                "bsr_code": "",
                "deductee_count": 0,
                "deduction_total": 0.0,
                "traces_tds_total": 0.0,
                "sources": set(),
            },
        )
        if not bucket["challan_no"]:
            bucket["challan_no"] = challan_text
        resolved_booking_date = _first_non_empty(booking_date)
        if resolved_booking_date and not bucket["booking_date"]:
            bucket["booking_date"] = resolved_booking_date
        resolved_bsr_code = _first_non_empty(bsr_code)
        if resolved_bsr_code and not bucket["bsr_code"]:
            bucket["bsr_code"] = resolved_bsr_code
        bucket["deductee_count"] += 1
        bucket["deduction_total"] += _safe_float(deduction_amount)
        bucket["traces_tds_total"] += _safe_float(traces_tds)
        bucket["sources"].add(source)

    traces_rows = _list_records(db, company_id, "traces")
    for row in traces_rows:
        if not _is_active_record(row):
            continue
        payload = _payload_as_dict(row.payload)
        ingest_row(
            payload.get("challan_no") or payload.get("voucher_no"),
            payload.get("booking_date") or payload.get("challan_date") or payload.get("deposit_date"),
            payload.get("bsr_code"),
            payload.get("deduction_amount") or payload.get("amount"),
            payload.get("traces_tds"),
            "traces_ingestion",
            payload.get("pan"),
            payload.get("section"),
            payload.get("transaction_date"),
        )

    stored_traces = (
        db.query(ComplianceTracesDeductee)
        .filter(ComplianceTracesDeductee.client_id == company_id)
        .order_by(ComplianceTracesDeductee.id.desc())
        .all()
    )
    for row in stored_traces:
        payload_json = row.payload_json or {}
        ingest_row(
            row.challan_no or payload_json.get("challan_no"),
            row.booking_date or payload_json.get("booking_date") or payload_json.get("challan_date"),
            payload_json.get("bsr_code"),
            row.deduction_amount if row.deduction_amount is not None else payload_json.get("deduction_amount"),
            row.traces_tds if row.traces_tds is not None else payload_json.get("traces_tds"),
            "traces_saved",
            row.pan or payload_json.get("pan"),
            row.section or payload_json.get("section"),
            row.transaction_date or payload_json.get("transaction_date"),
        )

    out: list[dict[str, Any]] = []
    for item in grouped.values():
        sources = sorted(item.pop("sources"))
        item["source"] = ", ".join(sources) if sources else "traces_ingestion"
        item["deduction_total"] = round(_safe_float(item.get("deduction_total")), 2)
        item["traces_tds_total"] = round(_safe_float(item.get("traces_tds_total")), 2)
        out.append(item)

    out.sort(
        key=lambda item: (
            _parse_ledger_date(item.get("booking_date")) or datetime.min,
            _natural_sort_key(item.get("challan_no")),
        ),
        reverse=True,
    )
    return out


def _build_books_vs_nsdl_snapshot(
    db: Session,
    company_id: int,
    traces_challan_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    nsdl_by_key = {
        str(row.get("_canonical_key") or ""): row
        for row in traces_challan_rows
        if str(row.get("_canonical_key") or "")
    }
    mapped_ledgers = _tds_payable_mapping_index(db, company_id)
    books_not_in_nsdl: list[dict[str, Any]] = []
    books_matched_nsdl_keys: set[str] = set()

    ledger_rows = _list_records(db, company_id, "ledger_entry")
    for row in ledger_rows:
        if not _is_active_record(row):
            continue
        payload = _payload_as_dict(row.payload)
        if _normalize_key(payload.get("status")) == "ignored":
            continue
        if not _is_payload_in_mapped_tds_payable_scope(payload, mapped_ledgers):
            continue
        manual_class = _normalize_key(payload.get("manual_classification"))
        auto_class = _normalize_key(_classify_ledger_entry(payload))
        final_class = manual_class or auto_class
        if final_class != "payment":
            continue
        reco_status = _normalize_key(payload.get("challan_reco_status"))
        candidate_refs = _extract_books_payment_challan_candidates(payload)
        matched_key = ""
        for candidate in candidate_refs:
            canonical = _canonical_challan_key(candidate)
            if canonical and canonical in nsdl_by_key:
                matched_key = canonical
                books_matched_nsdl_keys.add(canonical)
                break
        if matched_key:
            continue
        if reco_status in {"manual_challan_added", "marked_misclassified"}:
            continue
        amount = round(abs(_safe_float(payload.get("amount", row.amount))), 2)
        books_not_in_nsdl.append(
            {
                "record_key": row.record_key,
                "voucher_no": _first_non_empty(payload.get("voucher_no"), payload.get("reference"), row.record_key),
                "voucher_date": _first_non_empty(payload.get("voucher_date"), payload.get("date"), payload.get("accounting_date")),
                "branch": str(payload.get("branch") or "").strip(),
                "ledger_name": _first_non_empty(payload.get("ledger_name"), payload.get("books_ledger_name")),
                "amount": amount,
                "reference": _first_non_empty(payload.get("reference"), payload.get("ref_no")),
                "challan_no": str(payload.get("challan_no") or "").strip(),
                "inferred_challan": candidate_refs[0] if candidate_refs else "",
                "status": "pending_manual_review",
            }
        )

    books_not_in_nsdl.sort(
        key=lambda item: (
            _parse_ledger_date(item.get("voucher_date")) or datetime.min,
            _natural_sort_key(item.get("voucher_no")),
        ),
        reverse=True,
    )
    nsdl_not_in_books: list[dict[str, Any]] = []
    traces_conso_challans: list[dict[str, Any]] = []
    for row in traces_challan_rows:
        item = dict(row)
        canonical_key = str(item.pop("_canonical_key", "") or "")
        traces_conso_challans.append(item)
        if canonical_key and canonical_key not in books_matched_nsdl_keys:
            nsdl_not_in_books.append({**item, "status": "missing_in_books"})

    return {
        "traces_conso_challans": traces_conso_challans,
        "books_not_in_nsdl": books_not_in_nsdl,
        "nsdl_not_in_books": nsdl_not_in_books,
        "tds_payable_mapping_count": sum(len(branches) for branches in mapped_ledgers.values()),
    }


def _build_tds_payable_balance_rows(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    opening_balance_aliases = [
        "opening_balance",
        "Opening balance",
        "Opening Balance",
        "opening balance",
        "opening amount",
        "Opening amount",
        "Opening Amount",
    ]
    closing_balance_aliases = [
        "closing_balance",
        "Closing balance",
        "Closing Balance",
        "closing balance",
        "closing amount",
        "Closing amount",
        "Closing Amount",
    ]

    def _explicit_balance_value(row: dict[str, Any], aliases: list[str]) -> float | None:
        # Use strict lookup to avoid mapping generic fields like "amount"
        # to opening/closing balance aliases.
        raw = _payload_find_value_strict(row, aliases, None)
        if raw is None or str(raw).strip() == "":
            return None
        return round(_coerce_signed_balance_amount(raw), 2)

    for index, row in enumerate(entries):
        branch = str(row.get("branch") or "").strip()
        ledger_name = str(row.get("ledger_name") or "").strip()
        if not ledger_name:
            continue
        voucher_date = str(row.get("voucher_date") or "").strip()
        inferred_period = _extract_ledger_period_range_from_sheet_row([voucher_date]) if voucher_date else None
        period_start = str(row.get("ledger_period_start") or row.get("opening_date") or "").strip()
        period_end = str(row.get("ledger_period_end") or row.get("closing_date") or "").strip()
        row_financial_year = _normalize_financial_year_label(
            row.get("financial_year")
            or _fy_from_date(voucher_date)
            or _fy_from_date(period_end)
            or _fy_from_date(period_start)
        )
        group_key = f"{_normalize_key(branch)}::{_normalize_key(ledger_name)}::{_normalize_key(row_financial_year) or 'unknown'}"
        bucket = grouped.setdefault(
            group_key,
            {
                "branch": branch,
                "ledger_name": ledger_name,
                "entries": [],
                "period_start": "",
                "period_end": "",
                "financial_year": row_financial_year,
                "month_bucket": "",
                "explicit_opening_balance": None,
                "explicit_closing_balance": None,
                "opening_row_delta_total": 0.0,
                "opening_row_count": 0,
            },
        )
        sort_value_dt = _parse_ledger_date(voucher_date)
        delta_value = _safe_float(row.get("amount"))
        bucket["entries"].append(
            {
                "date": voucher_date,
                "sort_value": sort_value_dt or datetime.min,
                "index": index,
                "delta": delta_value,
            }
        )
        row_classification = _normalize_key(
            row.get("classification")
            or row.get("entry_type")
            or row.get("manual_classification")
            or row.get("auto_classification")
            or row.get("tagging")
        )
        if row_classification == "opening" and abs(delta_value) > 1e-9:
            bucket["opening_row_delta_total"] = round(_safe_float(bucket.get("opening_row_delta_total")) + delta_value, 2)
            bucket["opening_row_count"] = int(bucket.get("opening_row_count") or 0) + 1
        if period_start and not bucket["period_start"]:
            bucket["period_start"] = period_start
        elif inferred_period and not bucket["period_start"]:
            bucket["period_start"] = inferred_period[0]
        if period_end and not bucket["period_end"]:
            bucket["period_end"] = period_end
        elif inferred_period and not bucket["period_end"]:
            bucket["period_end"] = inferred_period[1]
        if row_financial_year and not str(bucket.get("financial_year") or "").strip():
            bucket["financial_year"] = row_financial_year
        row_month_bucket = str(row.get("month_bucket") or _month_bucket(voucher_date)).strip().lower()
        if row_month_bucket and not str(bucket.get("month_bucket") or "").strip():
            bucket["month_bucket"] = row_month_bucket
        explicit_opening = _explicit_balance_value(row, opening_balance_aliases)
        explicit_closing = _explicit_balance_value(row, closing_balance_aliases)
        if explicit_opening is not None:
            if bucket["explicit_opening_balance"] is None:
                bucket["explicit_opening_balance"] = explicit_opening
            elif abs(_safe_float(bucket["explicit_opening_balance"])) <= 1e-9 and abs(explicit_opening) > 1e-9:
                bucket["explicit_opening_balance"] = explicit_opening
        if explicit_closing is not None:
            if bucket["explicit_closing_balance"] is None:
                bucket["explicit_closing_balance"] = explicit_closing
            elif abs(_safe_float(bucket["explicit_closing_balance"])) <= 1e-9 and abs(explicit_closing) > 1e-9:
                bucket["explicit_closing_balance"] = explicit_closing

    out: list[dict[str, Any]] = []
    for bucket in grouped.values():
        sorted_entries = sorted(bucket["entries"], key=lambda item: (item["sort_value"], item["index"]))
        if not sorted_entries:
            continue
        opening_date = bucket["period_start"] or str(sorted_entries[0].get("date") or "")
        closing_date = bucket["period_end"] or str(sorted_entries[-1].get("date") or "")
        opening_balance = (
            round(_safe_float(bucket.get("explicit_opening_balance")), 2)
            if bucket.get("explicit_opening_balance") is not None
            else round(_safe_float(bucket.get("opening_row_delta_total")), 2)
            if int(bucket.get("opening_row_count") or 0) > 0
            else 0.0
        )
        closing_balance = (
            round(_safe_float(bucket.get("explicit_closing_balance")), 2)
            if bucket.get("explicit_closing_balance") is not None
            else round(sum(_safe_float(item.get("delta")) for item in sorted_entries), 2)
        )
        out.append(
            {
                "branch": bucket["branch"],
                "ledger_name": bucket["ledger_name"],
                "opening_date": opening_date,
                "opening_balance": opening_balance,
                "closing_date": closing_date,
                "closing_balance": closing_balance,
                "financial_year": str(bucket.get("financial_year") or "").strip(),
                "month_bucket": str(bucket.get("month_bucket") or "").strip(),
            }
        )
    out.sort(key=lambda item: (_normalize_key(item.get("branch")), _normalize_key(item.get("ledger_name"))))
    return out


def _build_opening_closing_reconciliation(db: Session, company_id: int) -> dict[str, Any]:
    with OPENING_CLOSING_CACHE_LOCK:
        cached_entry = OPENING_CLOSING_CACHE.get(company_id)
        if cached_entry:
            cached_at = cached_entry.get("cached_at")
            if isinstance(cached_at, datetime):
                age_seconds = (datetime.utcnow() - cached_at).total_seconds()
                if age_seconds <= OPENING_CLOSING_CACHE_TTL_SECONDS:
                    return dict(cached_entry.get("data") or {})
            OPENING_CLOSING_CACHE.pop(company_id, None)

    mapped_ledgers = _tds_payable_mapping_index(db, company_id)
    ledger_entries = _list_records(db, company_id, "ledger_entry", order_desc=False)
    scoped_rows: list[dict[str, Any]] = []
    opening_rows: list[dict[str, Any]] = []
    deduction_rows: list[dict[str, Any]] = []
    payment_rows: list[dict[str, Any]] = []
    transfer_rows: list[dict[str, Any]] = []
    adjustment_rows: list[dict[str, Any]] = []
    movement = {"opening": 0.0, "deduction": 0.0, "payment": 0.0, "transfer": 0.0, "adjustment": 0.0, "others": 0.0}

    for row in ledger_entries:
        if not _is_active_record(row):
            continue
        payload = _payload_as_dict(row.payload)
        payload_status = _normalize_key(payload.get("status"))
        explicit_opening_value = _payload_find_value_strict(
            payload,
            [
                "opening_balance",
                "Opening balance",
                "Opening Balance",
                "opening balance",
                "opening amount",
                "Opening amount",
                "Opening Amount",
            ],
            "",
        )
        explicit_closing_value = _payload_find_value_strict(
            payload,
            [
                "closing_balance",
                "Closing balance",
                "Closing Balance",
                "closing balance",
                "closing amount",
                "Closing amount",
                "Closing Amount",
            ],
            "",
        )
        has_explicit_opening = str(explicit_opening_value or "").strip() != ""
        has_explicit_closing = str(explicit_closing_value or "").strip() != ""
        manual_class = _normalize_key(payload.get("manual_classification"))
        auto_class = _normalize_key(_classify_ledger_entry(payload))
        final_class = manual_class or auto_class
        in_mapped_scope = _is_payload_in_mapped_tds_payable_scope(payload, mapped_ledgers)
        if not in_mapped_scope:
            allow_fallback_scope = has_explicit_opening or has_explicit_closing or final_class == "opening"
            if not (allow_fallback_scope and _is_tds_payable_ledger_row(payload, mapped_ledgers)):
                continue
        if payload_status == "ignored" and not (has_explicit_opening or has_explicit_closing):
            continue
        if final_class not in movement:
            final_class = "others"
        amount = round(_safe_float(payload.get("amount", row.amount)), 2)
        if payload_status != "ignored":
            movement[final_class] += amount
        voucher_date = _first_non_empty(payload.get("voucher_date"), payload.get("date"), payload.get("accounting_date"))
        resolved_fy = _normalize_financial_year_label(
            _resolve_payload_financial_year(payload) or _fy_from_date(voucher_date)
        )
        item = {
            "record_key": row.record_key,
            "voucher_no": _first_non_empty(payload.get("voucher_no"), payload.get("reference"), row.record_key),
            "voucher_date": voucher_date,
            "branch": str(payload.get("branch") or "").strip(),
            "ledger_name": _first_non_empty(payload.get("ledger_name"), payload.get("books_ledger_name")),
            "narration": str(payload.get("narration") or "").strip(),
            "reference": _first_non_empty(payload.get("reference"), payload.get("ref_no")),
            "amount": amount,
            "classification": final_class,
            "financial_year": resolved_fy,
            "month_bucket": _month_bucket(voucher_date),
            "opening_date": str(payload.get("opening_date") or "").strip(),
            "closing_date": str(payload.get("closing_date") or "").strip(),
            "opening_balance": explicit_opening_value,
            "closing_balance": explicit_closing_value,
            "ledger_period_start": str(payload.get("ledger_period_start") or "").strip(),
            "ledger_period_end": str(payload.get("ledger_period_end") or "").strip(),
        }
        scoped_rows.append(item)
        if payload_status == "ignored":
            continue
        if final_class == "opening":
            opening_rows.append(item)
        elif final_class == "deduction":
            deduction_rows.append(item)
        elif final_class == "payment":
            payment_rows.append(item)
        elif final_class == "transfer":
            transfer_rows.append(item)
        elif final_class == "adjustment":
            adjustment_rows.append(item)

    opening_amount = round(sum(_safe_float(row.get("amount")) for row in opening_rows), 2)
    opening_adjustment_rows = [*adjustment_rows, *transfer_rows]
    opening_adjustments = round(sum(_safe_float(row.get("amount")) for row in opening_adjustment_rows), 2)
    balance_carried_forward = round(opening_amount + opening_adjustments, 2)

    deduction_amount = round(sum(_safe_float(row.get("amount")) for row in deduction_rows), 2)
    payment_amount = round(sum(_safe_float(row.get("amount")) for row in payment_rows), 2)
    transfer_amount = round(sum(_safe_float(row.get("amount")) for row in transfer_rows), 2)
    adjustment_amount = round(sum(_safe_float(row.get("amount")) for row in adjustment_rows), 2)
    final_ledger_balance = round(opening_amount + deduction_amount - payment_amount + transfer_amount + adjustment_amount, 2)

    balance_rows = _build_tds_payable_balance_rows(scoped_rows)
    books_opening_balance = round(sum(_safe_float(row.get("opening_balance")) for row in balance_rows), 2)
    books_closing_balance = round(sum(_safe_float(row.get("closing_balance")) for row in balance_rows), 2)

    result = {
        "tds_payable_ledger_mappings": [
            {"ledger_name": ledger_name, "branches": sorted(list(branches))}
            for ledger_name, branches in sorted(mapped_ledgers.items(), key=lambda item: item[0])
        ],
        "ledger_entry_count": len(scoped_rows),
        "opening": {
            "combined_opening_entries": {
                "count": len(opening_rows),
                "amount": opening_amount,
                "rows": opening_rows,
            },
            "adjustments": {
                "count": len(opening_adjustment_rows),
                "amount": opening_adjustments,
                "rows": opening_adjustment_rows,
            },
            "balance_carried_forward": balance_carried_forward,
            "books_opening_balance": books_opening_balance,
            "difference_vs_books": round(balance_carried_forward - books_opening_balance, 2),
        },
        "closing": {
            "tds_deducted_for_period": {
                "count": len(deduction_rows),
                "amount": deduction_amount,
                "rows": deduction_rows,
            },
            "tds_paid": {
                "count": len(payment_rows),
                "amount": payment_amount,
                "rows": payment_rows,
            },
            "transfers": {
                "count": len(transfer_rows),
                "amount": transfer_amount,
                "rows": transfer_rows,
            },
            "adjustments": {
                "count": len(adjustment_rows),
                "amount": adjustment_amount,
                "rows": adjustment_rows,
            },
            "final_ledger_balance": final_ledger_balance,
            "books_closing_balance": books_closing_balance,
            "difference_vs_books": round(final_ledger_balance - books_closing_balance, 2),
        },
        "balance_validation": {
            "rows": balance_rows,
            "books_opening_balance": books_opening_balance,
            "books_closing_balance": books_closing_balance,
        },
    }
    with OPENING_CLOSING_CACHE_LOCK:
        OPENING_CLOSING_CACHE[company_id] = {"cached_at": datetime.utcnow(), "data": result}
    return result


def _get_opening_closing_reconciliation_cached(company_id: int) -> dict[str, Any] | None:
    with OPENING_CLOSING_CACHE_LOCK:
        cached_entry = OPENING_CLOSING_CACHE.get(company_id)
        if not cached_entry:
            return None
        cached_at = cached_entry.get("cached_at")
        if not isinstance(cached_at, datetime):
            OPENING_CLOSING_CACHE.pop(company_id, None)
            return None
        age_seconds = (datetime.utcnow() - cached_at).total_seconds()
        if age_seconds > OPENING_CLOSING_CACHE_TTL_SECONDS:
            OPENING_CLOSING_CACHE.pop(company_id, None)
            return None
        data = cached_entry.get("data")
        if isinstance(data, dict):
            return dict(data)
    return None


def _fy_start_year(value: Any) -> int | None:
    fy = _normalize_financial_year_label(value)
    match = re.match(r"^(\d{4})-(\d{2})$", fy)
    if not match:
        return None
    try:
        return int(match.group(1))
    except ValueError:
        return None


def _month_bucket(value: Any) -> str:
    parsed = _parse_flexible_date(value)
    if parsed:
        return parsed.strftime("%Y-%m")
    text = str(value or "").strip()
    return text[:7] if re.match(r"^\d{4}-\d{2}", text) else ""


def _month_label(bucket: str) -> str:
    if not re.match(r"^\d{4}-\d{2}$", str(bucket or "").strip()):
        return str(bucket or "").strip()
    try:
        parsed = datetime.strptime(bucket, "%Y-%m")
        return parsed.strftime("%b %Y")
    except ValueError:
        return bucket


def _month_sort_key(bucket: str) -> tuple[int, int]:
    if not re.match(r"^\d{4}-\d{2}$", str(bucket or "").strip()):
        return (9999, 99)
    return (int(bucket[:4]), int(bucket[5:7]))


def _ledger_scope_key(ledger_name: Any, branch: Any) -> str:
    return f"{_normalize_key(ledger_name)}::{_normalize_key(branch)}"


def _build_coa_scope_lookup(db: Session, company_id: int) -> dict[str, dict[str, Any]]:
    lookup: dict[str, dict[str, Any]] = {}
    for row in _list_records(db, company_id, "chart_of_accounts", order_desc=False):
        if not _is_active_record(row):
            continue
        payload = _normalize_coa_row_payload(_payload_as_dict(row.payload))
        ledger_name = str(payload.get("ledger_name") or "").strip()
        if not ledger_name:
            continue
        branch = str(payload.get("branch") or "").strip()
        scoped_key = _ledger_scope_key(ledger_name, branch)
        generic_key = _ledger_scope_key(ledger_name, "")
        if scoped_key not in lookup:
            lookup[scoped_key] = payload
        if generic_key not in lookup:
            lookup[generic_key] = payload
    return lookup


def _build_coa_ledger_identity_lookup(db: Session, company_id: int) -> dict[str, dict[str, str]]:
    lookup: dict[str, dict[str, str]] = {}
    for row in _list_records(db, company_id, "chart_of_accounts", order_desc=False):
        if not _is_active_record(row):
            continue
        payload = _normalize_coa_row_payload(_payload_as_dict(row.payload))
        ledger_name = str(
            payload.get("ledger_name")
            or payload.get("books_ledger_name")
            or payload.get("party_name")
            or ""
        ).strip()
        normalized_ledger_name = _normalize_key(ledger_name)
        if not normalized_ledger_name:
            continue

        candidate = {
            "ledger_name": ledger_name,
            "pan": _normalize_pan(payload.get("pan") or payload.get("party_pan")),
            "gstin": str(payload.get("gstin") or payload.get("party_gstin") or "").strip().upper(),
            "tan": str(payload.get("tan") or payload.get("party_tan") or "").strip().upper(),
        }
        candidate_score = int(bool(candidate["pan"])) + int(bool(candidate["gstin"])) + int(bool(candidate["tan"]))
        existing = lookup.get(normalized_ledger_name)
        existing_score = (
            int(bool(existing.get("pan")))
            + int(bool(existing.get("gstin")))
            + int(bool(existing.get("tan")))
            if existing
            else -1
        )
        if not existing or candidate_score > existing_score:
            lookup[normalized_ledger_name] = candidate
    return lookup


def _build_tds_mapping_scope_lookup(db: Session, company_id: int) -> dict[str, dict[str, Any]]:
    lookup: dict[str, dict[str, Any]] = {}
    for row in _list_records(db, company_id, "tds_payable_ledger_mapping", order_desc=False):
        if not _is_active_record(row):
            continue
        payload = _normalize_tds_payable_ledger_mapping_payload(_payload_as_dict(row.payload))
        ledger_name = str(payload.get("ledger_name") or "").strip()
        if not ledger_name:
            continue
        branch = str(payload.get("branch") or "").strip()
        scoped_key = _ledger_scope_key(ledger_name, branch)
        generic_key = _ledger_scope_key(ledger_name, "")
        if scoped_key not in lookup:
            lookup[scoped_key] = payload
        if generic_key not in lookup:
            lookup[generic_key] = payload
    return lookup


def _lookup_by_scope(lookup: dict[str, dict[str, Any]], ledger_name: Any, branch: Any) -> dict[str, Any]:
    scoped_key = _ledger_scope_key(ledger_name, branch)
    if scoped_key in lookup:
        return lookup[scoped_key]
    return lookup.get(_ledger_scope_key(ledger_name, ""), {})


def _normalize_accounted_transaction_effect(value: Any) -> str:
    canonical = str(value or "").strip().lower()
    canonical = canonical.replace("_", " ").replace("-", " ")
    canonical = re.sub(r"\s+", " ", canonical).strip()
    if canonical in {"actual entry", "actual"}:
        return "actual entry"
    if canonical in {"transfer entry", "transfer", "pass on entry", "passon entry", "passon"}:
        return "transfer entry"
    if canonical in {"contra entry", "contra"}:
        return "contra entry"
    if canonical in {"reclassification entry", "reclassification"}:
        return "reclassification entry"
    return canonical


def _is_probable_tds_payable_ledger_without_mapping(
    *,
    ledger_name: str,
    final_classification: str,
    transaction_map: str,
    narration: str,
    voucher_type: str,
    entry_type: str,
) -> bool:
    ledger_key = _normalize_key(ledger_name)
    if not ledger_key:
        return False
    if not re.search(r"\btds\b", ledger_key):
        return False
    if re.search(r"\b(receivable|gst|cgst|sgst|igst|utgst|cash|bank)\b", ledger_key):
        return False
    combined_key = " ".join(
        [
            ledger_key,
            _normalize_key(transaction_map),
            _normalize_key(narration),
            _normalize_key(voucher_type),
            _normalize_key(entry_type),
        ]
    ).strip()
    if "tds payable" in combined_key:
        return True
    if "payable" in ledger_key:
        return True
    return final_classification in {"deduction", "payment", "opening", "transfer", "adjustment"}


def _normalize_accounted_ledger_entry(
    row: TdsRecord,
    coa_lookup: dict[str, dict[str, Any]],
    tds_mapping_lookup: dict[str, dict[str, Any]],
    payload_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload = payload_override if isinstance(payload_override, dict) else _payload_as_dict(row.payload)
    ledger_name = str(
        _payload_find_value(
            payload,
            ["books_ledger_name", "TDS Ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"],
            "",
        )
        or ""
    ).strip()
    branch = str(
        _payload_find_value(
            payload,
            ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"],
            "",
        )
        or ""
    ).strip()
    accounting_date = _normalize_ymd_date(
        _payload_find_value(payload, ["accounting_date", "Accounting date", "acounting date", "date", "voucher_date", "accounted_date"], "")
    )
    voucher_type = str(_payload_find_value(payload, ["voucher_type", "Voucher type", "vch_typ", "vch typ", "Vch Type"], "") or "").strip()
    voucher_no = str(
        _payload_find_value(
            payload,
            [
                "voucher_no",
                "Voucher Number",
                "voucher number",
                "vch no",
                "Vch No",
                "Vch No.",
                "ref_no",
                "Ref No",
                "ref no",
                "reference",
                "reference no",
                "reference number",
            ],
            row.record_key,
        )
        or row.record_key
    ).strip()
    ref_type = str(
        _payload_find_value(payload, ["ref_type", "Ref Type", "ref type", "reference_type", "reference type", "bill_ref_type", "bill ref type"], "")
        or ""
    ).strip()
    ref_no = str(
        _payload_find_value(payload, ["ref_no", "Ref No", "ref no", "reference_no", "reference no", "reference number", "ref number", "bill ref no"], voucher_no)
        or voucher_no
    ).strip()
    narration = str(_payload_find_value(payload, ["narration", "Narration", "description", "remarks"], "") or "").strip()
    party_name = str(
        _payload_find_value(
            payload,
            [
                "party_name",
                "partname/A/c name",
                "Party name",
                "party name",
                "a/c name",
                "vendor_name",
                "deductee_name",
                "against_ledger",
                "Against Ledger",
                "against ledger",
                "particulars",
                "Particulars",
            ],
            "",
        )
        or ""
    ).strip()
    debit_amount = _safe_float(
        _payload_find_value(
            payload,
            [
                "debit_amount",
                "Debit Amount",
                "Debit amount",
                "debit amount",
                "Debit amt",
                "debit amt",
                "dr_amount",
                "Dr Amount",
                "dr amount",
                "debit",
                "Dr",
                "dr",
            ],
            0,
        )
    )
    credit_amount = _safe_float(
        _payload_find_value(
            payload,
            [
                "credit_amount",
                "Credit Amount",
                "Credit amount",
                "credit amount",
                "Credit amt",
                "credit amt",
                "cr_amount",
                "Cr Amount",
                "cr amount",
                "credit",
                "Cr",
                "cr",
            ],
            0,
        )
    )
    amount = _safe_float(_payload_find_value(payload, ["amount", "Amount", "net_amount", "Net Amount"], debit_amount - credit_amount))
    if abs(amount) < 1e-9:
        if abs(debit_amount) > 1e-9 and abs(credit_amount) < 1e-9:
            amount = debit_amount
        elif abs(credit_amount) > 1e-9 and abs(debit_amount) < 1e-9:
            amount = -credit_amount
    manual_class = _normalize_key(payload.get("manual_classification") or payload.get("entry_type") or payload.get("tagging"))
    auto_class = _normalize_key(_classify_ledger_entry(payload))
    final_class = manual_class or auto_class
    if final_class not in {"opening", "deduction", "payment", "transfer", "adjustment", "others"}:
        final_class = "others"
    coa_payload = _lookup_by_scope(coa_lookup, ledger_name, branch)
    tds_mapping_payload = _lookup_by_scope(tds_mapping_lookup, ledger_name, branch)
    coa_category = _normalize_key(coa_payload.get("category"))
    ledger_mapping_category = _normalize_ledger_mapping_category(tds_mapping_payload.get("ledger_mapping_category"))
    treat_as_tds_payable = bool(tds_mapping_payload.get("treat_as_tds_payable"))
    payload_mapping_category = _normalize_ledger_mapping_category(
        _payload_find_value(payload, ["ledger_mapping_category", "ledger mapping category"], "")
    )
    if not ledger_mapping_category and payload_mapping_category:
        ledger_mapping_category = payload_mapping_category
    if ledger_mapping_category in {"tds_payable", "salary_payable"}:
        treat_as_tds_payable = True
    if not ledger_mapping_category and treat_as_tds_payable:
        ledger_mapping_category = "tds_payable"
    transaction_map = str(_payload_find_value(payload, ["transaction_map", "Transaction Map", "transaction map", "transaction_mapping"], "") or "").strip()
    fallback_tds_payable = False
    if not tds_mapping_payload:
        fallback_tds_payable = _is_probable_tds_payable_ledger_without_mapping(
            ledger_name=ledger_name,
            final_classification=final_class,
            transaction_map=transaction_map,
            narration=narration,
            voucher_type=voucher_type,
            entry_type=str(payload.get("entry_type") or payload.get("tagging") or ""),
        )
    transaction_effect = _normalize_accounted_transaction_effect(
        _payload_find_value(
            payload,
            ["transaction_effect", "Transaction Effect", "transaction effect", "transaction_effect_type", "transaction_effect_classification"],
            "",
        )
    )
    month_value = _month_bucket(accounting_date)
    fy_value = _normalize_financial_year_label(payload.get("financial_year") or _fy_from_date(accounting_date))
    return {
        "record_key": str(row.record_key or ""),
        "payload": payload,
        "branch": branch,
        "accounting_date": accounting_date,
        "voucher_type": voucher_type,
        "voucher_no": voucher_no,
        "ref_type": ref_type,
        "ref_no": ref_no,
        "narration": narration,
        "party_name": party_name,
        "ledger_name": ledger_name,
        "debit_amount": round(debit_amount, 2),
        "credit_amount": round(credit_amount, 2),
        "amount": round(amount, 2),
        "final_classification": final_class,
        "coa_category": coa_category,
        "ledger_mapping_category": ledger_mapping_category,
        "is_tds_payable": treat_as_tds_payable or ledger_mapping_category == "tds_payable" or fallback_tds_payable,
        "transaction_map": transaction_map,
        "transaction_effect": transaction_effect,
        "financial_year": fy_value,
        "month_bucket": month_value,
        "month_label": _month_label(month_value) if month_value else "",
    }


def _accounted_snapshot_mapping_scope_signature(mapped_tds_ledgers: dict[str, set[str]] | None) -> tuple[str, ...]:
    if not mapped_tds_ledgers:
        return ()
    parts: list[str] = []
    for ledger_key, branches in mapped_tds_ledgers.items():
        normalized_ledger_key = _normalize_key(ledger_key)
        if not normalized_ledger_key:
            continue
        normalized_branches = sorted({_normalize_key(branch) for branch in branches})
        parts.append(f"{normalized_ledger_key}:{','.join(normalized_branches)}")
    return tuple(sorted(parts))


def _extract_accounted_voucher_scope_fields(
    payload: dict[str, Any],
    default_voucher_no: str = "",
) -> tuple[str, str, str, str]:
    branch = str(
        _payload_find_value(
            payload,
            ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"],
            "",
        )
        or ""
    ).strip()
    accounting_date = _normalize_ymd_date(
        _payload_find_value(payload, ["accounting_date", "Accounting date", "acounting date", "date", "voucher_date", "accounted_date"], "")
    )
    voucher_type = str(_payload_find_value(payload, ["voucher_type", "Voucher type", "vch_typ", "vch typ", "Vch Type"], "") or "").strip()
    voucher_no = str(
        _payload_find_value(
            payload,
            [
                "voucher_no",
                "Voucher Number",
                "voucher number",
                "vch no",
                "Vch No",
                "Vch No.",
                "ref_no",
                "Ref No",
                "ref no",
                "reference",
                "reference no",
                "reference number",
            ],
            default_voucher_no,
        )
        or default_voucher_no
    ).strip()
    return branch, accounting_date, voucher_type, voucher_no


def _compose_accounted_voucher_key(branch: Any, accounting_date: Any, voucher_type: Any, voucher_no: Any) -> str:
    return " | ".join(
        [
            str(branch or "").strip(),
            str(accounting_date or "").strip(),
            str(voucher_type or "").strip(),
            str(voucher_no or "").strip(),
        ]
    )


def _accounted_tx_compose_key(*parts: Any) -> str:
    cleaned = [_normalize_key(part) for part in parts]
    if not any(cleaned):
        return ""
    return " | ".join(cleaned)


def _normalize_accounted_transaction_entry(row: TdsRecord) -> dict[str, Any]:
    payload = _payload_as_dict(row.payload)
    branch = str(
        _payload_find_value(
            payload,
            ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"],
            "",
        )
        or ""
    ).strip()
    accounting_date = _normalize_ymd_date(
        _payload_find_value(
            payload,
            ["accounting_date", "Accounting date", "acounting date", "Accounted Date", "date", "voucher_date", "invoice_date", "Invoice date"],
            "",
        )
    )
    voucher_type = str(_payload_find_value(payload, ["vch_typ", "vch typ", "voucher_type", "voucher type", "Vch Type"], "") or "").strip()
    voucher_no = str(
        _payload_find_value(
            payload,
            ["voucher_no", "voucher no", "voucher ref no", "vch no", "Voucher Number", "invoice_no", "invoice no", "invoice number"],
            row.record_key,
        )
        or row.record_key
    ).strip()
    ref_type = str(
        _payload_find_value(payload, ["ref_type", "Ref Type", "ref type", "reference_type", "reference type", "bill_ref_type", "bill ref type"], "")
        or ""
    ).strip()
    ref_no = str(
        _payload_find_value(payload, ["ref_no", "Ref No", "ref no", "reference_no", "reference no", "reference number", "bill ref no"], voucher_no)
        or voucher_no
    ).strip()
    party_name = str(
        _payload_find_value(
            payload,
            [
                "party_ledger_name",
                "Party Ledger Name",
                "party_name",
                "party name",
                "vendor_name",
                "vendor name",
                "deductee_name",
                "Deductee name",
                "against_ledger",
                "Against Ledger",
                "a/c name",
                "partname/A/c name",
            ],
            "",
        )
        or ""
    ).strip()
    party_pan = _normalize_pan(
        _payload_find_value(
            payload,
            [
                "party_pan",
                "Party PAN",
                "vendor_pan",
                "Vendor PAN",
                "pan",
                "PAN",
                "deductee_pan",
                "Deductee PAN",
            ],
            "",
        )
    )
    narration = str(_payload_find_value(payload, ["narration", "Narration", "description", "remarks"], "") or "").strip()
    nature_name = str(
        _payload_find_value(
            payload,
            [
                "books_ledger_name",
                "Books Ledger Name",
                "ledger_name",
                "ledger name",
                "expense_head_classification",
                "expense_acs_classification",
                "nature_of_transaction",
                "nature",
            ],
            "",
        )
        or ""
    ).strip()
    taxable_value = _safe_float(
        _payload_find_value(
            payload,
            ["taxable_value", "taxable value", "taxable amount", "computed_amount", "taxable_amount", "amount"],
            0,
        )
    )
    gst_amount = _safe_float(_payload_find_value(payload, ["gst_amount", "gst amount", "GST"], 0))
    invoice_value = _safe_float(
        _payload_find_value(
            payload,
            ["total_invoice_amount", "Total invoice amount", "Total Invoice value", "invoice_value", "Invoice value"],
            0,
        )
    )
    if abs(invoice_value) <= 1e-9 and (abs(taxable_value) > 1e-9 or abs(gst_amount) > 1e-9):
        invoice_value = taxable_value + gst_amount
    tds_payable_amount = _safe_float(
        _payload_find_value(
            payload,
            ["tds_deduction", "TDS Deduction", "tds_payable_amount", "TDS Payable amount", "books_tds", "TDS Amount", "tds_amount"],
            0,
        )
    )
    debit_amount = _safe_float(
        _payload_find_value(
            payload,
            [
                "debit_amount",
                "Debit Amount",
                "Debit amount",
                "debit amount",
                "Debit amt",
                "debit amt",
                "dr_amount",
                "Dr Amount",
                "dr amount",
                "debit",
                "Dr",
                "dr",
            ],
            0,
        )
    )
    credit_amount = _safe_float(
        _payload_find_value(
            payload,
            [
                "credit_amount",
                "Credit Amount",
                "Credit amount",
                "credit amount",
                "Credit amt",
                "credit amt",
                "cr_amount",
                "Cr Amount",
                "cr amount",
                "credit",
                "Cr",
                "cr",
            ],
            0,
        )
    )
    txn_amount = _safe_float(_payload_find_value(payload, ["amount", "Amount", "net_amount", "Net Amount"], debit_amount - credit_amount))
    if abs(txn_amount) <= 1e-9:
        if abs(debit_amount) > 1e-9 and abs(credit_amount) <= 1e-9:
            txn_amount = debit_amount
        elif abs(credit_amount) > 1e-9 and abs(debit_amount) <= 1e-9:
            txn_amount = -credit_amount
    party_amount = _payload_find_value(
        payload,
        ["party_amount", "party amount", "party ledger amount", "party_amount_actual", "net_payable_amount"],
        None,
    )
    party_amount_value = None if party_amount is None or str(party_amount).strip() == "" else _safe_float(party_amount)
    fy_value = _normalize_financial_year_label(payload.get("financial_year") or _fy_from_date(accounting_date))
    month_value = _month_bucket(accounting_date)
    return {
        "record_key": str(row.record_key or ""),
        "branch": branch,
        "accounting_date": accounting_date,
        "voucher_type": voucher_type,
        "voucher_no": voucher_no,
        "ref_type": ref_type,
        "ref_no": ref_no,
        "party_name": party_name,
        "pan": party_pan,
        "narration": narration,
        "nature_name": nature_name,
        "taxable_value": round(taxable_value, 2),
        "gst_amount": round(gst_amount, 2),
        "invoice_value": round(invoice_value, 2),
        "tds_payable_amount": round(tds_payable_amount, 2),
        "debit_amount": round(debit_amount, 2),
        "credit_amount": round(credit_amount, 2),
        "amount": round(txn_amount, 2),
        "party_amount": None if party_amount_value is None else round(party_amount_value, 2),
        "transaction_map": str(
            _payload_find_value(payload, ["transaction_map", "Transaction Map", "transaction map", "transaction_mapping"], "")
            or ""
        ).strip(),
        "financial_year": fy_value,
        "month_bucket": month_value,
        "month_label": _month_label(month_value) if month_value else "",
    }


def _build_accounted_transaction_index(db: Session, company_id: int) -> dict[str, list[dict[str, Any]]]:
    rows = [
        *_list_records(db, company_id, "transaction", order_desc=False),
        *_list_records(db, company_id, "tds_working", order_desc=False),
    ]
    index: dict[str, list[dict[str, Any]]] = {}
    seen_by_index_key: dict[str, set[str]] = {}
    for row in rows:
        if not _is_active_record(row):
            continue
        item = _normalize_accounted_transaction_entry(row)
        item_record_key = str(item.get("record_key") or "").strip()
        voucher_no = str(item.get("voucher_no") or "").strip()
        voucher_type = str(item.get("voucher_type") or "").strip()
        accounting_date = str(item.get("accounting_date") or "").strip()
        branch = str(item.get("branch") or "").strip()
        ref_type = str(item.get("ref_type") or "").strip()
        ref_no = str(item.get("ref_no") or "").strip()
        candidate_keys = [
            _accounted_tx_compose_key(branch, accounting_date, voucher_type, voucher_no, ref_type, ref_no),
            _accounted_tx_compose_key(accounting_date, voucher_type, voucher_no, ref_type, ref_no),
            _accounted_tx_compose_key(voucher_type, voucher_no, ref_type, ref_no),
            _accounted_tx_compose_key(branch, accounting_date, voucher_type, voucher_no),
            _accounted_tx_compose_key(accounting_date, voucher_type, voucher_no),
            _accounted_tx_compose_key(voucher_type, voucher_no),
            _accounted_tx_compose_key(accounting_date, voucher_no),
            _accounted_tx_compose_key(voucher_no),
        ]
        for key in candidate_keys:
            if not key:
                continue
            if item_record_key:
                bucket_seen = seen_by_index_key.setdefault(key, set())
                if item_record_key in bucket_seen:
                    continue
                bucket_seen.add(item_record_key)
            bucket = index.setdefault(key, [])
            bucket.append(item)
    return index


def _find_accounted_transactions_for_voucher(
    index: dict[str, list[dict[str, Any]]],
    voucher: dict[str, Any],
) -> list[dict[str, Any]]:
    branch = str(voucher.get("branch") or "").strip()
    accounting_date = str(voucher.get("accounting_date") or "").strip()
    voucher_type = str(voucher.get("voucher_type") or "").strip()
    voucher_no = str(voucher.get("voucher_no") or "").strip()
    ref_type = str(voucher.get("ref_type") or "").strip()
    ref_no = str(voucher.get("ref_no") or "").strip()
    candidate_keys = [
        _accounted_tx_compose_key(branch, accounting_date, voucher_type, voucher_no, ref_type, ref_no),
        _accounted_tx_compose_key(accounting_date, voucher_type, voucher_no, ref_type, ref_no),
        _accounted_tx_compose_key(voucher_type, voucher_no, ref_type, ref_no),
        _accounted_tx_compose_key(branch, accounting_date, voucher_type, voucher_no),
        _accounted_tx_compose_key(accounting_date, voucher_type, voucher_no),
        _accounted_tx_compose_key(voucher_type, voucher_no),
        _accounted_tx_compose_key(accounting_date, voucher_no),
        _accounted_tx_compose_key(voucher_no),
    ]
    for key in candidate_keys:
        if not key:
            continue
        rows = index.get(key) or []
        if not rows:
            continue
        return rows
    return []


def _unique_accounted_transactions_from_index(index: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    unique_by_key: dict[str, dict[str, Any]] = {}
    synthetic = 0
    for rows in index.values():
        for item in rows:
            record_key = str(item.get("record_key") or "").strip()
            key = record_key or f"synthetic::{synthetic}"
            if not record_key:
                synthetic += 1
            if key in unique_by_key:
                continue
            unique_by_key[key] = item
    return list(unique_by_key.values())


def _build_accounted_transaction_party_lookup(
    transactions: list[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    by_party: dict[str, list[dict[str, Any]]] = {}
    for item in transactions:
        party_key = _normalize_key(item.get("party_name"))
        if not party_key:
            continue
        by_party.setdefault(party_key, []).append(item)
    return by_party


def _build_without_expense_candidates_for_party(
    party_transactions: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for item in party_transactions:
        voucher_type = str(item.get("voucher_type") or "").strip()
        voucher_no = str(item.get("voucher_no") or "").strip()
        transaction_map = str(item.get("transaction_map") or "").strip()
        if not voucher_type and not voucher_no:
            continue
        key = (_normalize_key(voucher_type), _normalize_key(voucher_no), _normalize_key(transaction_map))
        if key not in grouped:
            grouped[key] = {
                "voucher_type": voucher_type,
                "voucher_no": voucher_no,
                "transaction_map": transaction_map,
                "nature_values": set(),
                "taxable_value": 0.0,
                "gst_total": 0.0,
                "invoice_value": 0.0,
            }
        bucket = grouped[key]
        nature_value = str(item.get("nature_name") or "").strip()
        if nature_value:
            bucket["nature_values"].add(nature_value)
        taxable_value = _safe_float(item.get("taxable_value"))
        gst_total = _safe_float(item.get("gst_amount"))
        invoice_value = _safe_float(item.get("invoice_value"))
        if abs(invoice_value) <= 1e-9 and (abs(taxable_value) > 1e-9 or abs(gst_total) > 1e-9):
            invoice_value = taxable_value + gst_total
        bucket["taxable_value"] = round(_safe_float(bucket.get("taxable_value")) + taxable_value, 2)
        bucket["gst_total"] = round(_safe_float(bucket.get("gst_total")) + gst_total, 2)
        bucket["invoice_value"] = round(_safe_float(bucket.get("invoice_value")) + invoice_value, 2)

    candidates: list[dict[str, Any]] = []
    for value in grouped.values():
        candidates.append(
            {
                "voucher_type": str(value.get("voucher_type") or "").strip(),
                "voucher_no": str(value.get("voucher_no") or "").strip(),
                "transaction_map": str(value.get("transaction_map") or "").strip(),
                "nature_of_expense": ", ".join(sorted(value.get("nature_values") or [])),
                "taxable_value": round(_safe_float(value.get("taxable_value")), 2),
                "gst_total": round(_safe_float(value.get("gst_total")), 2),
                "invoice_value": round(_safe_float(value.get("invoice_value")), 2),
            }
        )
    return sorted(
        candidates,
        key=lambda item: (
            _natural_sort_key(item.get("voucher_type")),
            _natural_sort_key(item.get("voucher_no")),
            _natural_sort_key(item.get("transaction_map")),
        ),
    )


def _select_without_expense_candidate(
    candidates: list[dict[str, Any]],
    voucher_type: str,
    voucher_no: str,
    transaction_map: str,
) -> dict[str, Any] | None:
    if not candidates:
        return None
    normalized_voucher_type = _normalize_key(voucher_type)
    normalized_voucher_no = _normalize_key(voucher_no)
    normalized_transaction_map = _normalize_key(transaction_map)
    if normalized_voucher_type or normalized_voucher_no or normalized_transaction_map:
        for candidate in candidates:
            candidate_voucher_type = _normalize_key(candidate.get("voucher_type"))
            candidate_voucher_no = _normalize_key(candidate.get("voucher_no"))
            candidate_transaction_map = _normalize_key(candidate.get("transaction_map"))
            if normalized_voucher_type and candidate_voucher_type != normalized_voucher_type:
                continue
            if normalized_voucher_no and candidate_voucher_no != normalized_voucher_no:
                continue
            if normalized_transaction_map and candidate_transaction_map != normalized_transaction_map:
                continue
            return candidate
        for candidate in candidates:
            candidate_voucher_type = _normalize_key(candidate.get("voucher_type"))
            candidate_voucher_no = _normalize_key(candidate.get("voucher_no"))
            if normalized_voucher_type and candidate_voucher_type != normalized_voucher_type:
                continue
            if normalized_voucher_no and candidate_voucher_no != normalized_voucher_no:
                continue
            return candidate
    return candidates[0]


def _is_party_coa_category(value: Any) -> bool:
    category = _normalize_key(value)
    if not category:
        return False
    if "liabilit" in category:
        return True
    if "asset" in category:
        return True
    return category in {"asset", "assets", "liability", "liabilities"}


def _is_expense_coa_category(value: Any) -> bool:
    category = _normalize_key(value)
    if not category:
        return False
    if "expense" in category:
        return True
    return category in {"expense", "expenses"}


def _is_cash_equivalent_accounted_row(item: dict[str, Any]) -> bool:
    mapping_category = _normalize_ledger_mapping_category(item.get("ledger_mapping_category"))
    if mapping_category == "cash_bank":
        return True
    ledger_name = str(item.get("ledger_name") or "")
    if re.search(r"\b(cash|bank|cash\s*&\s*cash\s*equivalent|cash\s*equivalent)\b", ledger_name, flags=re.IGNORECASE):
        return True
    transaction_map = str(item.get("transaction_map") or "")
    if re.search(r"(cash[_\s]*equiv|cash[_\s]*equivalent|cash|bank)", transaction_map, flags=re.IGNORECASE):
        return True
    return False


def _accounted_row_line_amount(item: dict[str, Any]) -> float:
    debit_value = abs(_safe_float(item.get("debit_amount")))
    credit_value = abs(_safe_float(item.get("credit_amount")))
    if debit_value > 1e-9 and credit_value <= 1e-9:
        return debit_value
    if credit_value > 1e-9 and debit_value <= 1e-9:
        return credit_value
    amount_value = abs(_safe_float(item.get("amount")))
    if amount_value > 1e-9:
        return amount_value
    return max(debit_value, credit_value)


def _accounted_tds_line_signed_amount(item: dict[str, Any]) -> float:
    """Return signed TDS payable amount where credit is +ve and debit is -ve."""
    debit_raw = _safe_float(item.get("debit_amount"))
    credit_raw = _safe_float(item.get("credit_amount"))
    debit_value = abs(debit_raw)
    credit_value = abs(credit_raw)
    if debit_value > 1e-9 and credit_value <= 1e-9:
        return -debit_value
    if credit_value > 1e-9 and debit_value <= 1e-9:
        return credit_value
    if debit_value > 1e-9 or credit_value > 1e-9:
        net_value = credit_value - debit_value
        if abs(net_value) > 1e-9:
            return net_value
    amount_value = _safe_float(item.get("amount"))
    if abs(amount_value) > 1e-9:
        # Accounted rows normalize amount as debit-credit.
        # TDS payable sign convention is inverse: credit should be positive.
        return -amount_value
    return 0.0


def _apply_accounted_direction(value: float, direction: int) -> float:
    if abs(value) <= 1e-9:
        return 0.0
    signed_direction = -1 if direction < 0 else 1
    return round(signed_direction * abs(value), 2)


def _build_tds_accounted_snapshot(
    db: Session,
    company_id: int,
    fast_mode: bool = False,
    mapped_tds_ledgers: dict[str, set[str]] | None = None,
) -> dict[str, Any]:
    mapped_scope_signature = _accounted_snapshot_mapping_scope_signature(mapped_tds_ledgers)
    cache_key = (company_id, bool(fast_mode), mapped_scope_signature)
    snapshot_signature = _accounted_snapshot_signature(db, company_id)
    with ACCOUNTED_SNAPSHOT_CACHE_LOCK:
        cached_entry = ACCOUNTED_SNAPSHOT_CACHE.get(cache_key)
        if cached_entry:
            cached_at = cached_entry.get("cached_at")
            if isinstance(cached_at, datetime):
                age_seconds = (datetime.utcnow() - cached_at).total_seconds()
                if (
                    age_seconds <= ACCOUNTED_SNAPSHOT_CACHE_TTL_SECONDS
                    and tuple(cached_entry.get("signature") or ()) == snapshot_signature
                ):
                    return dict(cached_entry.get("data") or {})
            ACCOUNTED_SNAPSHOT_CACHE.pop(cache_key, None)

    coa_lookup = _build_coa_scope_lookup(db, company_id)
    tds_mapping_lookup = _build_tds_mapping_scope_lookup(db, company_id)
    transaction_index = {} if fast_mode else _build_accounted_transaction_index(db, company_id)
    unique_transaction_rows = [] if fast_mode else _unique_accounted_transactions_from_index(transaction_index)
    transaction_by_party = {} if fast_mode else _build_accounted_transaction_party_lookup(unique_transaction_rows)
    ledger_entries = _list_records(db, company_id, "ledger_entry", order_desc=False)
    vouchers: dict[str, dict[str, Any]] = {}

    candidate_voucher_keys: set[str] | None = None
    if mapped_tds_ledgers:
        candidate_voucher_keys = set()
        for row in ledger_entries:
            if not _is_active_record(row):
                continue
            payload = _payload_as_dict(row.payload)
            ledger_name = str(
                _payload_find_value(
                    payload,
                    ["books_ledger_name", "TDS Ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"],
                    "",
                )
                or ""
            ).strip()
            if not ledger_name:
                continue
            branch_value, accounting_date_value, voucher_type_value, voucher_no_value = _extract_accounted_voucher_scope_fields(
                payload,
                str(row.record_key or ""),
            )
            if not _is_tds_ledger_in_mapped_scope(mapped_tds_ledgers, ledger_name, branch_value):
                continue
            voucher_key = _compose_accounted_voucher_key(branch_value, accounting_date_value, voucher_type_value, voucher_no_value)
            if voucher_key.strip():
                candidate_voucher_keys.add(voucher_key)

    for row in ledger_entries:
        if not _is_active_record(row):
            continue
        payload_override: dict[str, Any] | None = None
        if candidate_voucher_keys is not None:
            payload_override = _payload_as_dict(row.payload)
            branch_value, accounting_date_value, voucher_type_value, voucher_no_value = _extract_accounted_voucher_scope_fields(
                payload_override,
                str(row.record_key or ""),
            )
            voucher_key = _compose_accounted_voucher_key(branch_value, accounting_date_value, voucher_type_value, voucher_no_value)
            if not voucher_key.strip() or voucher_key not in candidate_voucher_keys:
                continue
        normalized = _normalize_accounted_ledger_entry(row, coa_lookup, tds_mapping_lookup, payload_override=payload_override)
        voucher_key = _compose_accounted_voucher_key(
            normalized.get("branch"),
            normalized.get("accounting_date"),
            normalized.get("voucher_type"),
            normalized.get("voucher_no"),
        )
        if not voucher_key.strip():
            continue
        bucket = vouchers.setdefault(
            voucher_key,
            {
                "voucher_key": voucher_key,
                "branch": normalized["branch"],
                "accounting_date": normalized["accounting_date"],
                "voucher_type": normalized["voucher_type"],
                "voucher_no": normalized["voucher_no"],
                "ref_type": "",
                "ref_no": "",
                "narration": normalized["narration"],
                "financial_year": normalized["financial_year"],
                "month_bucket": normalized["month_bucket"],
                "month_label": normalized["month_label"],
                "rows": [],
            },
        )
        bucket["rows"].append(normalized)
        if not str(bucket.get("ref_type") or "").strip() and str(normalized.get("ref_type") or "").strip():
            bucket["ref_type"] = str(normalized.get("ref_type") or "").strip()
        if not str(bucket.get("ref_no") or "").strip() and str(normalized.get("ref_no") or "").strip():
            bucket["ref_no"] = str(normalized.get("ref_no") or "").strip()
        if not str(bucket.get("narration") or "").strip() and str(normalized.get("narration") or "").strip():
            bucket["narration"] = normalized["narration"]
        if not str(bucket.get("financial_year") or "").strip() and str(normalized.get("financial_year") or "").strip():
            bucket["financial_year"] = normalized["financial_year"]
        if not str(bucket.get("month_bucket") or "").strip() and str(normalized.get("month_bucket") or "").strip():
            bucket["month_bucket"] = normalized["month_bucket"]
            bucket["month_label"] = normalized["month_label"]

    deducted_rows: list[dict[str, Any]] = []
    paid_rows: list[dict[str, Any]] = []
    tds_ledger_names_all: set[str] = set()
    branch_values: set[str] = set()
    month_values: set[str] = set()
    fy_values_set: set[str] = set()
    deductee_by_name: dict[str, list[dict[str, Any]]] = (_build_deductee_lookup(db, company_id).get("by_name") or {})

    for voucher in vouchers.values():
        rows = voucher.get("rows") or []
        payable_rows = [item for item in rows if item.get("is_tds_payable")]
        if not payable_rows:
            continue
        branch_values.add(str(voucher.get("branch") or "").strip())
        if str(voucher.get("month_bucket") or "").strip():
            month_values.add(str(voucher.get("month_bucket") or "").strip())
        if str(voucher.get("financial_year") or "").strip():
            fy_values_set.add(_normalize_financial_year_label(voucher.get("financial_year")))

        tds_ledger_names = sorted(
            {
                str(item.get("ledger_name") or "").strip()
                for item in payable_rows
                if str(item.get("ledger_name") or "").strip()
            }
        )
        tds_ledger_names_all.update(tds_ledger_names)
        voucher_type_key = _normalize_key(voucher.get("voucher_type"))
        is_payment_or_receipt = voucher_type_key in {"payment", "receipt"}
        non_tds_non_cash_rows = [
            item
            for item in rows
            if not item.get("is_tds_payable")
            and not _is_cash_equivalent_accounted_row(item)
        ]
        skip_deducted_for_payment_receipt = is_payment_or_receipt and not non_tds_non_cash_rows
        display_ref_type = _first_non_empty(*[item.get("ref_type") for item in payable_rows], voucher.get("ref_type"))
        display_ref_no = _first_non_empty(*[item.get("ref_no") for item in payable_rows], voucher.get("ref_no"), voucher.get("voucher_no"))
        matched_transactions = [] if fast_mode else _find_accounted_transactions_for_voucher(transaction_index, voucher)
        tx_party_names = [
            str(item.get("party_name") or "").strip()
            for item in matched_transactions
            if str(item.get("party_name") or "").strip()
        ]
        tx_nature_names = sorted(
            {
                str(item.get("nature_name") or "").strip()
                for item in matched_transactions
                if str(item.get("nature_name") or "").strip()
            }
        )
        tx_taxable_value = round(sum(_safe_float(item.get("taxable_value")) for item in matched_transactions), 2)
        tx_gst_total = round(sum(_safe_float(item.get("gst_amount")) for item in matched_transactions), 2)
        tx_invoice_value = round(sum(_safe_float(item.get("invoice_value")) for item in matched_transactions), 2)
        if abs(tx_invoice_value) <= 1e-9 and (abs(tx_taxable_value) > 1e-9 or abs(tx_gst_total) > 1e-9):
            tx_invoice_value = round(tx_taxable_value + tx_gst_total, 2)
        tx_tds_deducted = round(sum(abs(_safe_float(item.get("tds_payable_amount"))) for item in matched_transactions), 2)

        def _tx_party_amount_value(item: dict[str, Any]) -> float:
            explicit_party_amount = item.get("party_amount")
            if explicit_party_amount is not None and str(explicit_party_amount).strip() != "":
                return _safe_float(explicit_party_amount)
            debit_value = _safe_float(item.get("debit_amount"))
            credit_value = _safe_float(item.get("credit_amount"))
            if abs(debit_value) > 1e-9 and abs(credit_value) <= 1e-9:
                return debit_value
            if abs(credit_value) > 1e-9 and abs(debit_value) <= 1e-9:
                return -credit_value
            return _safe_float(item.get("amount"))


        # Strict party rule: only Asset or Liabilities category.
        # Exclude mapped GST/Cash/TDS ledgers from party resolution.
        strict_party_rows = [
            item for item in rows
            if _is_party_coa_category(item.get("coa_category"))
            and not item.get("is_tds_payable")
            and item.get("ledger_mapping_category") not in {"gst_input", "gst_output", "gst_input_rcm", "gst_output_rcm", "cash_bank"}
            and not re.search(r"\b(cgst|sgst|igst|utgst|gst|cash|bank)\b", str(item.get("ledger_name") or ""), flags=re.IGNORECASE)
        ]
        unmapped_party_rows = [
            item for item in strict_party_rows
            if _normalize_ledger_mapping_category(item.get("ledger_mapping_category")) in {"", "unmapped"}
        ]
        party_rows_for_selection = unmapped_party_rows if unmapped_party_rows else strict_party_rows
        party_credit_rows = [item for item in party_rows_for_selection if _safe_float(item.get("credit_amount")) > 0]
        party_actual_credit_rows = [item for item in party_credit_rows if item.get("transaction_effect") == "actual entry"]
        if party_actual_credit_rows:
            party_source_rows = party_actual_credit_rows
        elif party_credit_rows:
            party_source_rows = party_credit_rows
        else:
            party_source_rows = party_rows_for_selection
        primary_party_row = max(party_source_rows, key=lambda item: abs(_safe_float(item.get("amount"))), default=None)
        party_name = str(
            (primary_party_row or {}).get("ledger_name")
            or (primary_party_row or {}).get("party_name")
            or ""
        ).strip()

        # Strict nature rule: only Expense OR mapped Fixed Asset OR mapped Goods Purchase.
        strict_nature_rows = [
            item for item in rows
            if _is_expense_coa_category(item.get("coa_category"))
            or item.get("ledger_mapping_category") in {
                "expenses",
                "purchase_goods",
                "plant_machinery",
                "equipment",
                "building",
                "furniture",
                "land",
                "motor_vehicle",
                "purchase_other_fixed_asset",
            }
        ]
        nature_actual_rows = [item for item in strict_nature_rows if item.get("transaction_effect") == "actual entry"]
        if nature_actual_rows:
            strict_nature_rows = nature_actual_rows
        nature_ledger_names = sorted(
            {
                str(item.get("ledger_name") or "").strip()
                for item in strict_nature_rows
                if str(item.get("ledger_name") or "").strip()
            }
        )
        taxable_value = round(sum(_safe_float(item.get("amount")) for item in strict_nature_rows), 2)

        gst_rows = [
            item for item in rows
            if item.get("ledger_mapping_category") in {"gst_input", "gst_output", "gst_input_rcm", "gst_output_rcm"}
            or re.search(r"\b(cgst|sgst|igst|utgst|gst)\b", str(item.get("ledger_name") or ""), flags=re.IGNORECASE)
        ]
        gst_input_rows = [item for item in gst_rows if item.get("ledger_mapping_category") in {"gst_input", "gst_input_rcm"}]
        gst_output_rows = [item for item in gst_rows if item.get("ledger_mapping_category") in {"gst_output", "gst_output_rcm"}]
        gst_input_debit_total = round(
            sum(abs(_safe_float(item.get("debit_amount"))) for item in gst_input_rows if abs(_safe_float(item.get("debit_amount"))) > 1e-9),
            2,
        )
        gst_output_total = round(sum(_accounted_row_line_amount(item) for item in gst_output_rows), 2)
        gst_rcm_yes = gst_input_debit_total > 1e-9 and gst_output_total > 1e-9
        if gst_rcm_yes:
            gst_total = round(gst_input_debit_total - gst_output_total, 2)
        elif gst_input_rows:
            gst_total = round(sum(abs(_safe_float(item.get("amount"))) for item in gst_input_rows), 2)
        else:
            gst_total = round(
                sum(abs(_safe_float(item.get("amount"))) for item in gst_rows),
                2,
            )
        gst_rcm = f"Yes - {round(gst_input_debit_total, 2)}" if gst_rcm_yes else "No"

        tds_deducted = round(sum(_accounted_tds_line_signed_amount(item) for item in payable_rows), 2)

        fallback_remarks: list[str] = []
        if not party_name and tx_party_names:
            party_name = tx_party_names[0]
            fallback_remarks.append("Party derived from transaction upload fallback")
        normalized_party_name = _normalize_key(party_name)
        tx_party_rows_named = [
            item
            for item in matched_transactions
            if normalized_party_name
            and _normalize_key(item.get("party_name")) == normalized_party_name
        ]
        tx_party_rows_by_ledger = [
            item
            for item in matched_transactions
            if normalized_party_name
            and _normalize_key(item.get("nature_name")) == normalized_party_name
        ]
        tx_party_rows_selected = tx_party_rows_by_ledger if tx_party_rows_by_ledger else tx_party_rows_named
        pan_source_rows = tx_party_rows_selected if tx_party_rows_selected else matched_transactions
        party_pan = next((_normalize_pan(item.get("pan")) for item in pan_source_rows if _normalize_pan(item.get("pan"))), "")
        if not party_pan and normalized_party_name:
            candidates = deductee_by_name.get(normalized_party_name, [])
            if len(candidates) == 1:
                party_pan = _normalize_pan((candidates[0] or {}).get("pan"))
        tx_party_amount_actual = 0.0
        if tx_party_rows_selected:
            explicit_values = [
                abs(_safe_float(item.get("party_amount")))
                for item in tx_party_rows_selected
                if item.get("party_amount") is not None and str(item.get("party_amount")).strip() != ""
            ]
            if explicit_values:
                tx_party_amount_actual = round(max(explicit_values), 2)
                fallback_remarks.append("Party amount taken from transaction section explicit party_amount")
            else:
                line_values = [abs(_tx_party_amount_value(item)) for item in tx_party_rows_selected]
                non_zero_values = [value for value in line_values if abs(value) > 1e-9]
                tx_party_amount_actual = round(max(non_zero_values) if non_zero_values else 0.0, 2)
                fallback_remarks.append("Party amount taken from transaction section party-ledger line debit/credit")
        if not nature_ledger_names and tx_nature_names:
            nature_ledger_names = tx_nature_names
            fallback_remarks.append("Nature derived from transaction upload fallback")
        if not strict_nature_rows and abs(tx_taxable_value) > 1e-9:
            taxable_value = tx_taxable_value
            fallback_remarks.append("Taxable value derived from transaction upload fallback")
        if not gst_rows and abs(tx_gst_total) > 1e-9:
            gst_total = tx_gst_total
            fallback_remarks.append("GST derived from transaction upload fallback")
        if abs(tds_deducted) <= 1e-9 and abs(tx_tds_deducted) > 1e-9:
            tds_deducted = tx_tds_deducted
            fallback_remarks.append("TDS deducted derived from transaction upload fallback")

        entry_direction = -1 if tds_deducted < -1e-9 else 1
        taxable_value = _apply_accounted_direction(taxable_value, entry_direction)
        gst_total = _apply_accounted_direction(gst_total, entry_direction)
        tds_deducted = _apply_accounted_direction(tds_deducted, entry_direction)

        invoice_value = round(taxable_value + gst_total, 2)
        if abs(invoice_value) <= 1e-9 and abs(tx_invoice_value) > 1e-9:
            invoice_value = _apply_accounted_direction(tx_invoice_value, entry_direction)
            fallback_remarks.append("Invoice value derived from transaction upload fallback")
        party_amount_calculated = round(invoice_value - tds_deducted, 2)
        selected_party_rows = [
            item for item in party_source_rows
            if _normalize_key(item.get("ledger_name") or item.get("party_name")) == _normalize_key(party_name)
        ]
        party_amount_actual = round(
            max((_accounted_row_line_amount(item) for item in selected_party_rows), default=0.0),
            2,
        )
        selected_party_mapping_category = _normalize_ledger_mapping_category((primary_party_row or {}).get("ledger_mapping_category"))
        party_from_unmapped_asset_liability = selected_party_mapping_category in {"", "unmapped"}
        if party_amount_actual <= 1e-9 and party_source_rows:
            party_amount_actual = round(max((_accounted_row_line_amount(item) for item in party_source_rows), default=0.0), 2)
        if not party_from_unmapped_asset_liability and abs(tx_party_amount_actual) > 1e-9:
            party_amount_actual = tx_party_amount_actual
        elif party_from_unmapped_asset_liability and party_amount_actual > 1e-9:
            fallback_remarks.append("Party amount taken from unmapped Asset/Liabilities ledger row")
        party_amount_actual = _apply_accounted_direction(party_amount_actual, entry_direction)
        party_diff = round(party_amount_calculated - party_amount_actual, 2)
        remarks_parts: list[str] = []
        if not party_source_rows:
            remarks_parts.append("Party not found in Asset/Liabilities category rows")
        if not strict_nature_rows:
            remarks_parts.append("Nature not found in Expense/Fixed Asset/Goods Purchase rows")
        if not gst_rows:
            remarks_parts.append("GST rows not found")
        if fast_mode:
            remarks_parts.append("Fast load: transaction upload cross-match skipped")
        elif matched_transactions:
            remarks_parts.append("Voucher matched with transaction upload")
        else:
            remarks_parts.append("No matched transaction upload rows")
        remarks_parts.extend(fallback_remarks)
        if abs(party_diff) <= 1:
            remarks_parts.append("Party amount matched")
        else:
            remarks_parts.append(f"Party amount mismatch {round(abs(party_diff), 2)}")
        party_candidate_rows: list[dict[str, Any]] = []
        if not fast_mode and normalized_party_name:
            party_candidate_rows = _build_without_expense_candidates_for_party(
                transaction_by_party.get(normalized_party_name, [])
            )
        if not party_candidate_rows and matched_transactions:
            party_candidate_rows = _build_without_expense_candidates_for_party(matched_transactions)
        if not party_candidate_rows:
            voucher_transaction_maps = sorted(
                {
                    str(item.get("transaction_map") or "").strip()
                    for item in rows
                    if str(item.get("transaction_map") or "").strip()
                }
            )
            fallback_transaction_map = voucher_transaction_maps[0] if len(voucher_transaction_maps) == 1 else ""
            party_candidate_rows = [
                {
                    "voucher_type": str(voucher.get("voucher_type") or "").strip(),
                    "voucher_no": str(voucher.get("voucher_no") or "").strip(),
                    "transaction_map": fallback_transaction_map,
                    "nature_of_expense": ", ".join(nature_ledger_names),
                    "taxable_value": round(taxable_value, 2),
                    "gst_total": round(gst_total, 2),
                    "invoice_value": round(invoice_value, 2),
                }
            ]

        selected_candidate = _select_without_expense_candidate(
            party_candidate_rows,
            str(voucher.get("voucher_type") or ""),
            str(voucher.get("voucher_no") or ""),
            "",
        )
        selected_transaction_map = str((selected_candidate or {}).get("transaction_map") or "").strip()
        if not skip_deducted_for_payment_receipt:
            deducted_rows.append(
                {
                    "voucher_key": voucher["voucher_key"],
                    "branch": voucher["branch"],
                    "accounting_date": voucher["accounting_date"],
                    "voucher_type": voucher["voucher_type"],
                    "voucher_no": voucher["voucher_no"],
                    "ref_type": display_ref_type,
                    "ref_no": display_ref_no,
                    "narration": voucher.get("narration") or "",
                    "party_name": party_name,
                    "party_pan": party_pan,
                    "nature_of_transaction_ledger_name": ", ".join(nature_ledger_names),
                    "taxable_value": taxable_value,
                    "gst_total": gst_total,
                    "invoice_value": invoice_value,
                    "tds_deducted": tds_deducted,
                    "tds_ledger_name": ", ".join(tds_ledger_names),
                    "tds_ledger_names": tds_ledger_names,
                    "party_amount_calculated": party_amount_calculated,
                    "party_amount_actual": party_amount_actual,
                    "party_amount_difference": party_diff,
                    "match_status": "Matched" if abs(party_diff) <= 1 else "Mismatch",
                    "gst_rcm": gst_rcm,
                    "manual_voucher_type": str(voucher.get("voucher_type") or "").strip(),
                    "manual_voucher_no": str(voucher.get("voucher_no") or "").strip(),
                    "transaction_map": selected_transaction_map,
                    "without_expense_candidates": party_candidate_rows,
                    "remarks": "; ".join([part for part in remarks_parts if part]) or "Computed from ledger mapping",
                    "financial_year": voucher.get("financial_year") or "",
                    "month_bucket": voucher.get("month_bucket") or "",
                    "month_label": voucher.get("month_label") or "",
                }
            )

        tds_payable_debit_rows = [
            item for item in payable_rows
            if _safe_float(item.get("debit_amount")) > 0 or _safe_float(item.get("amount")) > 0
        ]
        tds_payable_credit_rows = [
            item for item in payable_rows
            if _safe_float(item.get("credit_amount")) > 0 or _safe_float(item.get("amount")) < 0
        ]
        bank_cash_credit_rows = [
            item for item in rows
            if (
                item.get("ledger_mapping_category") == "cash_bank"
                or re.search(r"\b(cash|bank)\b", str(item.get("ledger_name") or ""), flags=re.IGNORECASE)
            )
            and (_safe_float(item.get("credit_amount")) > 0 or _safe_float(item.get("amount")) < 0)
        ]
        bank_cash_debit_rows = [
            item for item in rows
            if (
                item.get("ledger_mapping_category") == "cash_bank"
                or re.search(r"\b(cash|bank)\b", str(item.get("ledger_name") or ""), flags=re.IGNORECASE)
            )
            and (_safe_float(item.get("debit_amount")) > 0 or _safe_float(item.get("amount")) > 0)
        ]
        has_payment_pattern = bool(tds_payable_debit_rows and bank_cash_credit_rows)
        has_receipt_reversal_pattern = bool(tds_payable_credit_rows and bank_cash_debit_rows)
        if has_payment_pattern or has_receipt_reversal_pattern:
            tds_debit_total = round(
                sum(
                    _safe_float(item.get("debit_amount"))
                    if _safe_float(item.get("debit_amount")) > 0
                    else abs(_safe_float(item.get("amount")))
                    for item in tds_payable_debit_rows
                ),
                2,
            )
            tds_credit_total = round(
                sum(
                    _safe_float(item.get("credit_amount"))
                    if _safe_float(item.get("credit_amount")) > 0
                    else abs(_safe_float(item.get("amount")))
                    for item in tds_payable_credit_rows
                ),
                2,
            )
            bank_credit_total = round(
                sum(
                    _safe_float(item.get("credit_amount"))
                    if _safe_float(item.get("credit_amount")) > 0
                    else abs(_safe_float(item.get("amount")))
                    for item in bank_cash_credit_rows
                ),
                2,
            )
            bank_debit_total = round(
                sum(
                    _safe_float(item.get("debit_amount"))
                    if _safe_float(item.get("debit_amount")) > 0
                    else abs(_safe_float(item.get("amount")))
                    for item in bank_cash_debit_rows
                ),
                2,
            )
            positive_paid_component = min(tds_debit_total, bank_credit_total) if has_payment_pattern else 0.0
            negative_paid_component = min(tds_credit_total, bank_debit_total) if has_receipt_reversal_pattern else 0.0
            tds_paid_amount = round(positive_paid_component - negative_paid_component, 2)
            bank_cash_total = round(positive_paid_component - negative_paid_component, 2)
            bank_cash_ledger_names = sorted(
                {
                    str(item.get("ledger_name") or "").strip()
                    for item in [*bank_cash_credit_rows, *bank_cash_debit_rows]
                    if str(item.get("ledger_name") or "").strip()
                }
            )
            remarks = "TDS payable debit matched with Bank/Cash credit"
            if has_receipt_reversal_pattern and not has_payment_pattern:
                remarks = "Reverse payment identified from Receipt pattern (TDS payable credit with Bank/Cash debit)"
            elif has_payment_pattern and has_receipt_reversal_pattern:
                remarks = "Net paid amount after adjusting payment and reverse receipt patterns"
            challan_no = _first_non_empty(
                *[
                    item.get("payload", {}).get("challan_no")
                    for item in [*tds_payable_debit_rows, *tds_payable_credit_rows]
                ],
                display_ref_no,
                voucher.get("voucher_no"),
            )
            paid_rows.append(
                {
                    "voucher_key": voucher["voucher_key"],
                    "branch": voucher["branch"],
                    "accounting_date": voucher["accounting_date"],
                    "voucher_type": voucher["voucher_type"],
                    "voucher_no": voucher["voucher_no"],
                    "ref_type": display_ref_type,
                    "ref_no": display_ref_no,
                    "narration": voucher.get("narration") or "",
                    "tds_ledger_name": ", ".join(tds_ledger_names),
                    "tds_ledger_names": tds_ledger_names,
                    "amount_paid": tds_paid_amount,
                    "tds_paid_amount": tds_paid_amount,
                    "bank_cash_ledger_name": ", ".join(bank_cash_ledger_names),
                    "bank_cash_amount": bank_cash_total,
                    "challan_no": challan_no,
                    "remarks": remarks,
                    "financial_year": voucher.get("financial_year") or "",
                    "month_bucket": voucher.get("month_bucket") or "",
                    "month_label": voucher.get("month_label") or "",
                }
            )

    deducted_rows.sort(
        key=lambda item: (
            _parse_ledger_date(item.get("accounting_date")) or datetime.min,
            _natural_sort_key(item.get("voucher_no")),
            _natural_sort_key(item.get("voucher_type")),
        )
    )
    paid_rows.sort(
        key=lambda item: (
            _parse_ledger_date(item.get("accounting_date")) or datetime.min,
            _natural_sort_key(item.get("voucher_no")),
            _natural_sort_key(item.get("voucher_type")),
        )
    )
    if fast_mode:
        # Fast mode prefers cached opening/closing data, but falls back to a fresh
        # build when cache is empty so KPI balances do not collapse to zero.
        opening_closing = _get_opening_closing_reconciliation_cached(company_id)
        balance_rows_raw = (((opening_closing or {}).get("balance_validation") or {}).get("rows")) or []
        if not balance_rows_raw:
            opening_closing = _build_opening_closing_reconciliation(db, company_id)
            balance_rows_raw = (((opening_closing.get("balance_validation") or {}).get("rows")) or [])
    else:
        opening_closing = _build_opening_closing_reconciliation(db, company_id)
        balance_rows_raw = (((opening_closing.get("balance_validation") or {}).get("rows")) or [])
    balance_rows: list[dict[str, Any]] = []
    for row in balance_rows_raw:
        branch = str(row.get("branch") or "").strip()
        ledger_name = str(row.get("ledger_name") or "").strip()
        if not ledger_name:
            continue
        opening_date = str(row.get("opening_date") or "").strip()
        closing_date = str(row.get("closing_date") or "").strip()
        fy = _normalize_financial_year_label(
            row.get("financial_year") or _fy_from_date(closing_date) or _fy_from_date(opening_date)
        )
        month_bucket = str(row.get("month_bucket") or _month_bucket(closing_date or opening_date)).strip().lower()
        if fy:
            fy_values_set.add(fy)
        if month_bucket:
            month_values.add(month_bucket)
        if branch:
            branch_values.add(branch)
        tds_ledger_names_all.add(ledger_name)
        balance_rows.append(
            {
                "branch": branch,
                "tds_ledger_name": ledger_name,
                "opening_date": opening_date,
                "opening_balance": round(_safe_float(row.get("opening_balance")), 2),
                "closing_date": closing_date,
                "uploaded_closing_balance": round(_safe_float(row.get("closing_balance")), 2),
                "financial_year": fy,
                "month_bucket": month_bucket,
            }
        )
    fy_values = sorted(
        {value for value in fy_values_set if value},
        key=lambda fy: (_fy_start_year(fy) if _fy_start_year(fy) is not None else -1),
        reverse=True,
    )
    month_values_sorted = sorted({value for value in month_values if value}, key=_month_sort_key)
    result = {
        "deducted_rows": deducted_rows,
        "paid_rows": paid_rows,
        "balance_rows": balance_rows,
        "financial_years": fy_values,
        "months": month_values_sorted,
        "branches": sorted({value for value in branch_values if value}),
        "tds_ledger_names": sorted({value for value in tds_ledger_names_all if value}),
        "opening_closing_reconciliation": opening_closing,
    }
    with ACCOUNTED_SNAPSHOT_CACHE_LOCK:
        ACCOUNTED_SNAPSHOT_CACHE[cache_key] = {
            "cached_at": datetime.utcnow(),
            "signature": snapshot_signature,
            "data": result,
        }
        if len(ACCOUNTED_SNAPSHOT_CACHE) > ACCOUNTED_SNAPSHOT_CACHE_MAX_ENTRIES:
            oldest_key = min(
                ACCOUNTED_SNAPSHOT_CACHE.keys(),
                key=lambda key: ACCOUNTED_SNAPSHOT_CACHE.get(key, {}).get("cached_at") or datetime.min,
            )
            ACCOUNTED_SNAPSHOT_CACHE.pop(oldest_key, None)
    return result


def _build_challan_management_extended_snapshot(
    db: Session,
    company_id: int,
    filters: dict[str, bool] | None = None,
) -> dict[str, Any]:
    base_snapshot = _challan_management_snapshot(db, company_id, filters)
    traces_challan_rows = _build_traces_challan_snapshot(db, company_id)
    comparison_snapshot = _build_books_vs_nsdl_snapshot(db, company_id, traces_challan_rows)
    opening_closing = _build_opening_closing_reconciliation(db, company_id)
    return {
        **base_snapshot,
        "traces_conso_challans": comparison_snapshot["traces_conso_challans"],
        "books_not_in_nsdl": comparison_snapshot["books_not_in_nsdl"],
        "nsdl_not_in_books": comparison_snapshot["nsdl_not_in_books"],
        "opening_closing_reconciliation": opening_closing,
        "tds_payable_mapping_count": comparison_snapshot["tds_payable_mapping_count"],
    }


def _build_section_rule_index(
    applicability: list[TdsRecord],
) -> tuple[dict[str, list[str]], set[str]]:
    category_rules: dict[str, list[str]] = defaultdict(list)
    all_sections: set[str] = set()
    for rule in applicability:
        section = str((rule.payload or {}).get("section_code") or rule.record_key or "").strip().upper()
        if not section:
            continue
        all_sections.add(section)
        for category in (rule.payload or {}).get("expense_categories", []):
            key = _normalize_key(category)
            if key and section not in category_rules[key]:
                category_rules[key].append(section)
    return dict(category_rules), all_sections


def _section_mapping_snapshot(
    db: Session,
    company_id: int,
    filters: dict[str, Any] | None = None,
) -> dict[str, Any]:
    filters = filters or {}
    applicability = _list_records(db, company_id, "applicability_master")
    transactions = _list_records(db, company_id, "transaction")
    category_rules, all_sections = _build_section_rule_index(applicability)
    rows: list[dict[str, Any]] = []
    validation_errors: list[dict[str, Any]] = []

    for tx in transactions:
        payload = tx.payload or {}
        category = str(payload.get("expense_category") or "").strip()
        vendor = str(payload.get("vendor_code") or payload.get("vendor_key") or "").strip()
        pan = _normalize_pan(payload.get("vendor_pan") or payload.get("pan"))
        manual_section = str(payload.get("manual_section") or "").strip().upper()
        selected_section = str(payload.get("section") or "").strip().upper()
        applicable_sections = category_rules.get(_normalize_key(category), [])
        suggested = applicable_sections[0] if len(applicable_sections) == 1 else ""
        final_selected = manual_section or selected_section or suggested
        mapped = bool(final_selected)
        multi_case = len(applicable_sections) > 1
        override = bool(manual_section)

        mapping_status = "mapped" if mapped else "unmapped"
        if multi_case and not final_selected:
            mapping_status = "multi_section_pending"
        elif multi_case:
            mapping_status = "multi_section_resolved"

        if not mapped:
            validation_errors.append(
                {
                    "transaction_key": tx.record_key,
                    "error_code": "MISSING_SECTION",
                    "message": "Mandatory TDS section tagging is missing",
                }
            )
        elif all_sections and final_selected not in all_sections:
            validation_errors.append(
                {
                    "transaction_key": tx.record_key,
                    "error_code": "INVALID_SECTION",
                    "message": f"Section '{final_selected}' is not configured in applicability rules",
                }
            )

        item = {
            "transaction_key": tx.record_key,
            "expense_category": category or "Uncategorized",
            "vendor": vendor,
            "pan": pan,
            "suggested_section": "MULTIPLE" if multi_case else suggested,
            "applicable_sections": applicable_sections,
            "selected_section": final_selected,
            "mapping_status": mapping_status,
            "override_status": "manual_override" if override else "auto_or_default",
            "is_unmapped": not mapped,
            "is_multi_section": multi_case,
            "is_override": override,
            "audit": payload.get("mapping_audit") or [],
        }

        if filters.get("unmapped_only") and not item["is_unmapped"]:
            continue
        if filters.get("multi_only") and not item["is_multi_section"]:
            continue
        if filters.get("overridden_only") and not item["is_override"]:
            continue
        if filters.get("vendor") and _normalize_key(filters["vendor"]) not in _normalize_key(item["vendor"]):
            continue
        if filters.get("pan") and _normalize_key(filters["pan"]) not in _normalize_key(item["pan"]):
            continue
        if filters.get("section") and _normalize_key(filters["section"]) != _normalize_key(item["selected_section"]):
            continue

        rows.append(item)

    summary = {
        "mapped_transactions": sum(1 for x in rows if not x["is_unmapped"]),
        "unmapped_transactions": sum(1 for x in rows if x["is_unmapped"]),
        "manual_overrides": sum(1 for x in rows if x["is_override"]),
        "multi_section_cases": sum(1 for x in rows if x["is_multi_section"]),
    }
    return {"count": len(rows), "rows": rows, "summary": summary, "validation_errors": validation_errors}


def _enforce_section_tagging(db: Session, company_id: int) -> None:
    snapshot = _section_mapping_snapshot(db, company_id)
    blocking = [
        x
        for x in snapshot["validation_errors"]
        if x["error_code"] in {"MISSING_SECTION", "INVALID_SECTION"}
    ]
    if blocking:
        raise HTTPException(
            status_code=400,
            detail={
                "message": "All transactions must have valid section tagging before computation or reconciliation",
                "errors": blocking,
            },
        )


def _parse_date(value: Any, field_name: str) -> datetime:
    raw = str(value or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail=f"{field_name} is required")
    try:
        return datetime.strptime(raw, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"{field_name} must be in YYYY-MM-DD format") from exc


def _validate_rate(value: Any, field_name: str) -> float:
    rate = _safe_float(value, -1)
    if rate < 0 or rate > 100:
        raise HTTPException(status_code=400, detail=f"{field_name} must be between 0 and 100")
    return rate


def _master_type_or_404(area: str) -> str:
    mapped = MASTER_TYPES.get(area)
    if not mapped:
        raise HTTPException(status_code=404, detail="Unknown master area")
    return mapped


def _validate_master_payload(
    db: Session,
    company_id: int,
    area: str,
    record_key: str,
    payload: dict[str, Any],
    existing: TdsRecord | None = None,
) -> dict[str, Any]:
    normalized = dict(payload)

    if area == "deductor":
        tan = str(_payload_find_value(normalized, ["tan", "deductor_tan"], "")).strip().upper()
        pan = _normalize_pan(_payload_find_value(normalized, ["pan", "deductor_pan"], ""))
        name = str(_payload_find_value(normalized, ["name", "deductor_name"], "")).strip()
        deductor_type_raw = str(_payload_find_value(normalized, ["deductor_type", "deductorType"], "")).strip()
        type_lookup = {item.lower(): item for item in DEDUCTOR_TYPE_OPTIONS}
        deductor_type = type_lookup.get(deductor_type_raw.lower(), deductor_type_raw)
        if not tan:
            raise HTTPException(status_code=400, detail="TAN is required")
        if not TAN_REGEX.match(tan):
            raise HTTPException(status_code=400, detail="Invalid TAN format")
        if not pan:
            raise HTTPException(status_code=400, detail="PAN is required")
        if not PAN_REGEX.match(pan):
            raise HTTPException(status_code=400, detail="Invalid PAN format")
        if not name:
            raise HTTPException(status_code=400, detail="Deductor name is required")
        if not deductor_type:
            raise HTTPException(status_code=400, detail="Deductor type is required")
        if deductor_type not in DEDUCTOR_TYPE_OPTIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Deductor type is invalid. Allowed values: {', '.join(DEDUCTOR_TYPE_OPTIONS)}",
            )

        required_field_aliases: list[tuple[str, list[str]]] = [
            ("Address", ["address"]),
            ("City", ["city"]),
            ("State", ["state"]),
            ("Pin Code", ["pin_code", "pinCode", "pincode"]),
            ("Phone Number", ["phone_number", "phoneNumber", "telephone"]),
            ("Email", ["email"]),
            ("Authorized Person Name", ["authorized_name", "authorizedName", "responsible_person_name"]),
            ("Authorized Person Designation", ["authorized_designation", "authorizedDesignation", "responsible_person_designation"]),
            ("Authorized Person Email", ["authorized_email", "authorizedEmail", "responsible_person_email"]),
            ("Authorized Person Mobile", ["authorized_mobile", "authorizedMobile", "responsible_person_mobile"]),
        ]
        missing_fields = [
            label
            for label, aliases in required_field_aliases
            if not str(_payload_find_value(normalized, aliases, "")).strip()
        ]
        if missing_fields:
            raise HTTPException(
                status_code=400,
                detail=f"Missing mandatory deductor fields: {', '.join(missing_fields)}",
            )

        responsible_person_name = str(
            _payload_find_value(normalized, ["responsible_person_name", "authorized_name", "authorizedName"], "")
        ).strip()
        responsible_person_pan = _normalize_pan(
            _payload_find_value(normalized, ["responsible_person_pan", "authorized_pan"], pan)
        )
        if not PAN_REGEX.match(responsible_person_pan):
            raise HTTPException(status_code=400, detail="Invalid Authorized Person PAN format")

        normalized.update(
            {
                "tan": tan,
                "pan": pan,
                "name": name,
                "deductor_type": deductor_type,
                "name_as_per_department_records": str(
                    _payload_find_value(normalized, ["name_as_per_department_records", "name_as_per_department", "nameAsPerDepartment"], "")
                ).strip(),
                "responsible_person_name": responsible_person_name,
                "responsible_person_pan": responsible_person_pan,
                "responsible_person_designation": str(
                    _payload_find_value(
                        normalized,
                        ["responsible_person_designation", "authorized_designation", "authorizedDesignation"],
                        "",
                    )
                ).strip(),
                "responsible_person_email": str(
                    _payload_find_value(normalized, ["responsible_person_email", "authorized_email", "authorizedEmail"], "")
                ).strip(),
                "responsible_person_mobile": str(
                    _payload_find_value(normalized, ["responsible_person_mobile", "authorized_mobile", "authorizedMobile"], "")
                ).strip(),
            }
        )

    elif area == "upload_config":
        source = str(normalized.get("source") or normalized.get("data_source") or "").strip().lower()
        allowed_sources = {"edox_connector", "edox_books", "tally", "zoho"}
        if source not in allowed_sources:
            raise HTTPException(status_code=400, detail="Source must be one of: Edox Connector, Edox Books, Tally, Zoho")

        has_multiple_raw = normalized.get("has_multiple_branches")
        if has_multiple_raw is None:
            has_multiple_raw = normalized.get("multiple_branches")
        if has_multiple_raw is None:
            has_multiple_raw = normalized.get("is_multiple_branch")
        has_multiple_branches = str(has_multiple_raw).strip().lower() in {"yes", "y", "true", "1"}

        tally_branch_mode = str(
            normalized.get("tally_branch_mode") or normalized.get("branch_mode") or normalized.get("tally_mode") or ""
        ).strip().lower()
        branch_name = str(normalized.get("branch_name") or normalized.get("branch") or "").strip()
        tally_name = str(normalized.get("tally_name") or normalized.get("tally") or "").strip()

        if source != "tally":
            has_multiple_branches = False
            tally_branch_mode = ""
            branch_name = ""
            tally_name = ""
        else:
            if not tally_name:
                raise HTTPException(status_code=400, detail="Tally name is required")
            if has_multiple_branches:
                allowed_modes = {"single_tally_multiple_branches", "multiple_tally_per_branch"}
                if tally_branch_mode not in allowed_modes:
                    raise HTTPException(
                        status_code=400,
                        detail="Branch mode must be either single_tally_multiple_branches or multiple_tally_per_branch",
                    )
                if tally_branch_mode == "single_tally_multiple_branches":
                    branch_name = ""
                elif not branch_name:
                    raise HTTPException(status_code=400, detail="Branch name is required for multiple_tally_per_branch mode")
            else:
                tally_branch_mode = ""
                branch_name = ""

        normalized.update(
            {
                "source": source,
                "data_source": source,
                "has_multiple_branches": has_multiple_branches,
                "tally_branch_mode": tally_branch_mode,
                "branch_name": branch_name,
                "tally_name": tally_name,
            }
        )

    elif area == "person":
        person_types = normalized.get("person_types_by_residential_status", {})
        company_config = normalized.get("company_config", {})
        if not isinstance(person_types, dict):
            raise HTTPException(status_code=400, detail="person_types_by_residential_status must be an object")
        if not isinstance(company_config, dict):
            raise HTTPException(status_code=400, detail="company_config must be an object")
        cleaned_person_types: dict[str, list[str]] = {}
        for key, values in person_types.items():
            if isinstance(values, list):
                cleaned_person_types[str(key)] = [str(x).strip() for x in values if str(x).strip()]
        cleaned_company_config: dict[str, list[str]] = {}
        for key, values in company_config.items():
            if isinstance(values, list):
                cleaned_company_config[str(key)] = [str(x).strip() for x in values if str(x).strip()]
        normalized.update(
            {
                "person_types_by_residential_status": cleaned_person_types,
                "company_config": cleaned_company_config,
            }
        )

    elif area == "keyword":
        nature = str(
            normalized.get("nature_of_transaction")
            or normalized.get("nature")
            or normalized.get("transaction_nature")
            or ""
        ).strip()
        financial_year = str(normalized.get("financial_year") or normalized.get("financialYear") or "").strip()
        keyword_source = normalized.get("keywords") or normalized.get("keyword_set") or normalized.get("nature_keywords") or normalized.get("keyword") or ""
        if isinstance(keyword_source, list):
            keyword_list = [str(x).strip() for x in keyword_source if str(x).strip()]
        else:
            keyword_list = [x.strip() for x in re.split(r"[,\n;|]+", str(keyword_source)) if x.strip()]
        deduped_keywords: list[str] = []
        seen_keywords: set[str] = set()
        for item in keyword_list:
            normalized_item = item.strip()
            if not normalized_item:
                continue
            lowered = normalized_item.lower()
            if lowered in seen_keywords:
                continue
            seen_keywords.add(lowered)
            deduped_keywords.append(normalized_item)
        keyword_list = deduped_keywords

        if nature and financial_year:
            keyword_rows = _list_records(db, company_id, "keyword_master")
            for row in keyword_rows:
                if existing and row.id == existing.id:
                    continue
                if str(row.status or "").strip().lower() == "deleted":
                    continue
                row_payload = row.payload or {}
                row_fy = str(row_payload.get("financial_year") or row_payload.get("financialYear") or "").strip()
                row_nature = str(
                    row_payload.get("nature_of_transaction")
                    or row_payload.get("nature")
                    or row_payload.get("natureOfTransaction")
                    or row_payload.get("transaction_nature")
                    or ""
                ).strip()
                if row_fy == financial_year and row_nature.casefold() == nature.casefold():
                    raise HTTPException(
                        status_code=409,
                        detail=f'Keyword mapping already exists for nature "{nature}" in {financial_year}',
                    )

        normalized.update(
            {
                "nature_of_transaction": nature,
                "financial_year": financial_year,
                "keywords": ", ".join(keyword_list),
                "keyword_list": keyword_list,
            }
        )

    elif area in {"vendor", "customer"}:
        entity_label = "Vendor" if area == "vendor" else "Customer"
        entity_lower = entity_label.lower()
        name_field = "vendor_name" if area == "vendor" else "customer_name"
        email_field = "vendor_email" if area == "vendor" else "customer_email"
        phone_field = "vendor_phone" if area == "vendor" else "customer_phone"
        address_field = "vendor_address" if area == "vendor" else "customer_address"
        import_field = "is_import_vendor" if area == "vendor" else "is_import_customer"
        manual_rate_field = "manual_tds_rate" if area == "vendor" else "manual_customer_tds_rate"
        record_type = "vendor_master" if area == "vendor" else "customer_master"

        name = str(normalized.get(name_field) or normalized.get("name") or "").strip()
        pan = _normalize_pan(normalized.get("pan"))
        gstin = str(normalized.get("gstin") or normalized.get(f"{entity_lower}_gstin") or "").strip().upper()
        tan = str(normalized.get("tan") or normalized.get(f"{entity_lower}_tan") or "").strip().upper()
        email = str(normalized.get("email") or normalized.get(email_field) or "").strip().lower()
        phone_number = str(normalized.get("phone_number") or normalized.get("phone") or normalized.get(phone_field) or "").strip()
        address = str(normalized.get("address") or normalized.get(address_field) or "").strip()
        is_import = bool(normalized.get(import_field, False))
        manual_rate = _safe_float(normalized.get(manual_rate_field), _safe_float(normalized.get("manual_tds_rate"), _safe_float(normalized.get("manual_rate"))))
        pan_status = str(normalized.get("pan_status") or ("validated" if normalized.get("pan_validated") else "pending")).strip().lower()
        if not name:
            raise HTTPException(status_code=400, detail=f"{entity_label} name is required")
        if not pan:
            raise HTTPException(status_code=400, detail="PAN is required")
        if not _is_valid_pan(pan):
            raise HTTPException(status_code=400, detail="Invalid PAN format")
        if not email:
            raise HTTPException(status_code=400, detail="Email is required")
        if not EMAIL_REGEX.match(email):
            raise HTTPException(status_code=400, detail="Invalid email format")
        if gstin and not GSTIN_REGEX.match(gstin):
            raise HTTPException(status_code=400, detail="Invalid GSTIN format")
        if tan and not TAN_REGEX.match(tan):
            raise HTTPException(status_code=400, detail="Invalid TAN format")
        if phone_number:
            digit_count = len(re.sub(r"\D", "", phone_number))
            if digit_count < 7 or digit_count > 15:
                raise HTTPException(status_code=400, detail="Phone number must be between 7 and 15 digits")
        if pan_status not in {"validated", "invalid", "pending"}:
            raise HTTPException(status_code=400, detail="PAN status must be validated, invalid, or pending")
        if is_import and manual_rate > 0:
            _validate_rate(manual_rate, "Manual TDS rate")
        existing_pan = (
            db.query(TdsRecord)
            .filter(TdsRecord.company_id == company_id, TdsRecord.record_type == record_type)
            .all()
        )
        for row in existing_pan:
            if existing and row.id == existing.id:
                continue
            row_pan = _normalize_pan((row.payload or {}).get("pan"))
            if row_pan and row_pan == pan:
                raise HTTPException(status_code=409, detail=f"PAN already mapped to another {entity_lower}")
        normalized.update(
            {
                name_field: name,
                "name": name,
                "pan": pan,
                "gstin": gstin,
                "tan": tan,
                "email": email,
                "phone_number": phone_number,
                "address": address,
                "pan_status": pan_status,
                "pan_validated": pan_status == "validated",
                import_field: is_import,
                "manual_tds_rate": manual_rate if is_import else 0.0,
                manual_rate_field: manual_rate if is_import else 0.0,
            }
        )

    elif area == "deductee":
        deductee_id = str(normalized.get("deductee_id") or "").strip()
        deductee_name = str(
            _payload_find_value(
                normalized,
                ["deductee_name", "name", "Name", "deductee name", "Deductee Name"],
                "",
            )
            or ""
        ).strip()
        pan = _normalize_pan(_payload_find_value(normalized, ["pan", "PAN"], ""))
        residential_status = str(
            _payload_find_value(
                normalized,
                ["residential_status", "Residential", "residential status", "Residential Status"],
                "Resident",
            )
            or "Resident"
        ).strip()
        person_status = str(
            _payload_find_value(
                normalized,
                ["person_status", "Person", "person status", "Person Status"],
                "",
            )
            or ""
        ).strip()
        employee = _normalize_employee_value(
            _payload_find_value(normalized, ["employee", "Employee", "is_employee", "is employee"], ""),
            strict=True,
        )
        pan_status = _normalize_deductee_pan_status_text(
            _payload_find_value(
                normalized,
                [
                    "pan_status",
                    "pan_validity_status",
                    "pan validity status",
                    "PAN Validity Status",
                    "PAN Status",
                ],
                "pending",
            )
            or "pending"
        )
        pan_validation_date_raw = _payload_find_value_strict(
            normalized,
            [
                "pan_validation_date",
                "last_pan_validation_date",
                "validation date",
                "Validation Date",
                "Last PAN Validation Date",
            ],
            "",
        )
        pan_validation_date = str(pan_validation_date_raw).strip()
        vendor_key = str(normalized.get("vendor_key") or normalized.get("vendor_code") or "").strip()

        if not deductee_name:
            raise HTTPException(status_code=400, detail="Deductee name is required")
        if not pan or not _is_valid_pan(pan):
            raise HTTPException(status_code=400, detail="Valid PAN is required")
        if pan_validation_date:
            _parse_date(pan_validation_date, "Last PAN validation date")
        if vendor_key and not _find_record(db, company_id, "vendor_master", vendor_key):
            raise HTTPException(status_code=400, detail="Linked vendor does not exist")

        if not deductee_id:
            deductee_id = f"DED-{pan}"
        duplicate = _find_record(db, company_id, "deductee_master", deductee_id)
        if duplicate and (not existing or duplicate.id != existing.id):
            raise HTTPException(status_code=409, detail="Deductee ID already exists")
        pan_duplicate = (
            db.query(TdsRecord)
            .filter(TdsRecord.company_id == company_id, TdsRecord.record_type == "deductee_master")
            .all()
        )
        for row in pan_duplicate:
            if existing and row.id == existing.id:
                continue
            row_pan = _normalize_pan((row.payload or {}).get("pan"))
            if row_pan and row_pan == pan:
                raise HTTPException(status_code=409, detail="PAN already mapped to another deductee")

        normalized.update(
            {
                "deductee_id": deductee_id,
                "deductee_name": deductee_name,
                "name": deductee_name,
                "pan": pan,
                "residential_status": residential_status,
                "person_status": person_status,
                "employee": employee,
                "pan_status": pan_status,
                "pan_validity_status": pan_status,
                "pan_validation_date": pan_validation_date,
                "last_pan_validation_date": pan_validation_date,
                "pan_as_per_traces": _normalize_pan(normalized.get("pan_as_per_traces") or pan),
                "reconciliation_pan_mapping": bool(normalized.get("reconciliation_pan_mapping", True)),
            }
        )
        if vendor_key:
            normalized["vendor_key"] = vendor_key

    elif area == "applicability":
        section_code = str(normalized.get("section_code") or record_key).strip().upper()
        default_rate = _validate_rate(normalized.get("default_rate"), "Default TDS rate")
        higher_rate = _validate_rate(normalized.get("higher_rate"), "Higher TDS rate")
        tx_threshold = _safe_float(normalized.get("transaction_threshold"), -1)
        pan_threshold = _safe_float(normalized.get("pan_threshold"), -1)
        if tx_threshold < 0 or pan_threshold < 0:
            raise HTTPException(status_code=400, detail="Threshold values cannot be negative")
        if higher_rate < default_rate:
            raise HTTPException(status_code=400, detail="Higher TDS rate must be greater than or equal to default rate")
        computation_type = str(normalized.get("computation_type") or "").strip().lower()
        if computation_type not in {"from_zero", "after_threshold"}:
            raise HTTPException(status_code=400, detail="Computation type must be from_zero or after_threshold")
        start_date = _parse_date(normalized.get("effective_from"), "Effective from")
        end_date = _parse_date(normalized.get("effective_to"), "Effective to")
        if end_date < start_date:
            raise HTTPException(status_code=400, detail="Effective to date cannot be earlier than effective from")
        categories = normalized.get("expense_categories") or normalized.get("ledger_categories") or []
        if not isinstance(categories, list):
            raise HTTPException(status_code=400, detail="Expense or ledger categories must be a list")
        normalized.update(
            {
                "section_code": section_code,
                "default_rate": default_rate,
                "higher_rate": higher_rate,
                "transaction_threshold": tx_threshold,
                "pan_threshold": pan_threshold,
                "computation_type": computation_type,
                "expense_categories": [str(x).strip() for x in categories if str(x).strip()],
            }
        )

    elif area == "lower_deduction":
        vendor_key = str(normalized.get("vendor_key") or normalized.get("vendor_code") or "").strip()
        if not vendor_key:
            raise HTTPException(status_code=400, detail="Linked vendor is required")
        if not _find_record(db, company_id, "vendor_master", vendor_key):
            raise HTTPException(status_code=400, detail="Linked vendor does not exist")
        certificate_type = str(normalized.get("certificate_type") or "").strip().lower()
        if certificate_type not in {"lower", "nil"}:
            raise HTTPException(status_code=400, detail="Certificate type must be lower or nil")
        override_rate = 0.0 if certificate_type == "nil" else _validate_rate(normalized.get("override_rate"), "Lower deduction rate")
        limit_amount = _safe_float(normalized.get("limit_amount"), -1)
        if limit_amount <= 0:
            raise HTTPException(status_code=400, detail="TDS limit amount must be greater than zero")
        financial_year = str(normalized.get("financial_year") or "").strip()
        if not financial_year:
            raise HTTPException(status_code=400, detail="Financial year is required")
        utilized_amount = _safe_float(normalized.get("utilized_amount"), 0)
        if utilized_amount < 0:
            raise HTTPException(status_code=400, detail="Utilized amount cannot be negative")
        normalized.update(
            {
                "vendor_key": vendor_key,
                "certificate_type": certificate_type,
                "override_rate": override_rate,
                "limit_amount": limit_amount,
                "utilized_amount": utilized_amount,
                "financial_year": financial_year,
            }
        )

    elif area in {"exclusion", "no_deduction"}:
        vendor_key = str(normalized.get("vendor_key") or normalized.get("vendor_code") or "").strip()
        category = str(normalized.get("category") or "general").strip()
        if not vendor_key:
            raise HTTPException(status_code=400, detail="Vendor is required")
        if not _find_record(db, company_id, "vendor_master", vendor_key):
            raise HTTPException(status_code=400, detail="Linked vendor does not exist")
        if not category:
            raise HTTPException(status_code=400, detail="Exemption category is required")
        normalized.update({"vendor_key": vendor_key, "category": category})

    return normalized


def _deductee_record_key_from_payload(payload: dict[str, Any], fallback: str = "") -> str:
    pan = _normalize_pan(_payload_find_value(payload, ["pan", "PAN"], ""))
    if pan and _is_valid_pan(pan):
        return f"DED-{pan}"
    return str(fallback or "").strip()


def _normalize_employee_value(value: Any, *, strict: bool = False) -> str:
    raw = str(value or "").strip()
    if not raw:
        return "No"
    normalized = raw.lower()
    if normalized in {"yes", "y", "true", "1", "employee"}:
        return "Yes"
    if normalized in {"no", "n", "false", "0", "non-employee", "non employee", "na", "n/a", "not applicable"}:
        return "No"
    if strict:
        raise HTTPException(status_code=400, detail="Employee must be Yes or No")
    return "No"


def _normalize_deductee_pan_status_text(value: Any) -> str:
    raw = re.sub(r"\s+", " ", str(value or "").strip())
    if not raw:
        return "pending"
    return raw[:120]


def _normalize_deductee_payload(payload: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(payload or {})
    pan = _normalize_pan(_payload_find_value(normalized, ["pan", "PAN"], ""))
    name = str(
        _payload_find_value(
            normalized,
            ["name", "Name", "deductee_name", "deductee name", "Deductee Name"],
            "",
        )
        or ""
    ).strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required")
    if not pan or not _is_valid_pan(pan):
        raise HTTPException(status_code=400, detail="Valid PAN is required")
    pan_status = _normalize_deductee_pan_status_text(
        _payload_find_value(
            normalized,
            [
                "pan_validity_status",
                "pan_status",
                "pan validity status",
                "PAN Validity Status",
                "PAN Status",
            ],
            "pending",
        )
        or "pending"
    )
    last_pan_validation_date = str(
        _payload_find_value_strict(
            normalized,
            [
                "last_pan_validation_date",
                "pan_validation_date",
                "validation date",
                "Validation Date",
                "Last PAN Validation Date",
            ],
            "",
        )
        or ""
    ).strip()
    if last_pan_validation_date:
        _parse_date(last_pan_validation_date, "Last PAN validation date")
    residential_status = str(
        _payload_find_value(
            normalized,
            ["residential_status", "Residential", "residential status", "Residential Status"],
            "Resident",
        )
        or "Resident"
    ).strip()
    person_status = str(
        _payload_find_value(
            normalized,
            ["person_status", "Person", "person status", "Person Status"],
            "Individual",
        )
        or "Individual"
    ).strip()
    employee = _normalize_employee_value(
        _payload_find_value(
            normalized,
            ["employee", "Employee", "is_employee", "is employee"],
            "",
        ),
        strict=True,
    )
    deductee_id = f"DED-{pan}"
    return {
        "deductee_id": deductee_id,
        "deductee_name": name,
        "name": name,
        "pan": pan,
        "residential_status": residential_status,
        "person_status": person_status,
        "employee": employee,
        "pan_validity_status": pan_status,
        "pan_status": pan_status,
        "last_pan_validation_date": last_pan_validation_date,
        "pan_validation_date": last_pan_validation_date,
    }


def _serialize_deductee_row(row: TdsRecord) -> dict[str, Any]:
    payload = row.payload or {}
    return {
        "id": row.id,
        "record_key": row.record_key,
        "entity_id": row.company_id,
        "name": str(payload.get("name") or payload.get("deductee_name") or ""),
        "pan": _normalize_pan(payload.get("pan")),
        "residential_status": str(payload.get("residential_status") or ""),
        "person_status": str(payload.get("person_status") or ""),
        "employee": _normalize_employee_value(payload.get("employee") or payload.get("is_employee")),
        "pan_validity_status": str(payload.get("pan_validity_status") or payload.get("pan_status") or ""),
        "last_pan_validation_date": str(payload.get("last_pan_validation_date") or payload.get("pan_validation_date") or ""),
        "status": row.status,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        "created_by": str(payload.get("created_by") or "system"),
        "updated_by": str(payload.get("updated_by") or "system"),
    }


def _stringify_cell(value: Any) -> str:
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    return str(value or "").replace("\xa0", " ").strip()


def _coerce_amount(value: Any) -> float:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (int, float)):
        return float(value)
    text = _stringify_cell(value)
    if not text:
        return 0.0
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative = True
        text = text[1:-1]
    cleaned = text.replace(",", "")
    cleaned = re.sub(r"[^0-9.\-]", "", cleaned)
    if not cleaned:
        return 0.0
    try:
        parsed = float(cleaned)
    except ValueError:
        return 0.0
    return -parsed if negative else parsed


def _coerce_signed_balance_amount(value: Any) -> float:
    """Parse explicit balance cells with Dr/Cr or To/By sign conventions.

    Debit / To  => positive
    Credit / By => negative
    """
    amount = _coerce_amount(value)
    if abs(amount) <= 1e-9:
        return 0.0

    # Preserve explicit numeric sign if provided (e.g. -1000, (1000)).
    if amount < 0:
        return amount

    text = _stringify_cell(value)
    if not text:
        return amount

    tokens = {token.lower() for token in re.findall(r"[a-z]+", text)}
    has_credit_hint = any(token in {"cr", "credit", "by"} for token in tokens)
    has_debit_hint = any(token in {"dr", "debit", "to"} for token in tokens)

    canonical = _canonical_field_key(text)
    if canonical.endswith("cr") or canonical.startswith("cr"):
        has_credit_hint = True
    if canonical.endswith("dr") or canonical.startswith("dr"):
        has_debit_hint = True

    if has_credit_hint and not has_debit_hint:
        return -abs(amount)
    if has_debit_hint and not has_credit_hint:
        return abs(amount)
    return amount


def _extract_ledger_name_from_sheet_row(values: list[Any]) -> str:
    for index, value in enumerate(values):
        text = _stringify_cell(value)
        if not text:
            continue
        # Accept "Ledger: Name", "Ledger : Name", and "Ledger-Name" styles.
        explicit_match = re.match(r"^ledger\s*[:\-]\s*(.+)$", text, flags=re.IGNORECASE)
        if explicit_match:
            explicit = explicit_match.group(1).strip()
            if explicit:
                return explicit
            for next_value in values[index + 1 :]:
                candidate = _stringify_cell(next_value)
                if candidate:
                    return candidate
        # Accept label-only rows such as "Ledger" / "Ledger:" with value in next cell.
        if re.fullmatch(r"ledger\s*[:\-]?", text, flags=re.IGNORECASE):
            for next_value in values[index + 1 :]:
                candidate = _stringify_cell(next_value)
                if candidate:
                    return candidate
    return ""


def _is_ledger_account_marker_row(values: list[Any]) -> bool:
    keys = [_canonical_field_key(_stringify_cell(value)) for value in values if _stringify_cell(value)]
    if not keys:
        return False
    return any(key in {"ledgeraccount", "ledgerac"} for key in keys)


def _extract_ledger_period_range_from_sheet_row(values: list[Any]) -> tuple[str, str] | None:
    parts: list[str] = []
    for value in values:
        text = _stringify_cell(value)
        if text:
            parts.append(text)
    if not parts:
        return None
    row_text = " ".join(parts)
    match = re.search(
        r"(\d{1,2}[-/\s](?:[A-Za-z]{3}|\d{1,2})[-/\s]\d{2,4})\s*(?:to|TO|To)\s*(\d{1,2}[-/\s](?:[A-Za-z]{3}|\d{1,2})[-/\s]\d{2,4})",
        row_text,
    )
    if not match:
        return None
    start = _normalize_ymd_date(match.group(1))
    end = _normalize_ymd_date(match.group(2))
    if not start and not end:
        return None
    return start, end


def _find_tally_ledger_header_indexes(values: list[Any]) -> dict[str, int] | None:
    keys = [_canonical_field_key(_stringify_cell(v)) for v in values]
    if not any(keys):
        return None

    def _find_idx(candidates: set[str]) -> int:
        for idx, key in enumerate(keys):
            if key in candidates:
                return idx
        return -1

    indexes = {
        "date": _find_idx({"date"}),
        "particulars": _find_idx({"particulars"}),
        "voucher_type": _find_idx({"vchtype", "vouchertype", "vchtyp"}),
        "voucher_no": _find_idx({"vchno", "vchno", "voucherno", "vouchernumber"}),
        "debit": _find_idx({"debit", "debitamount"}),
        "credit": _find_idx({"credit", "creditamount"}),
        "ref_type": _find_idx({"reftype", "referencetype", "billreftype"}),
        "ref_no": _find_idx({"refno", "referenceno", "billrefno", "refnumber"}),
        "narration": _find_idx({"narration", "description", "remarks", "remark"}),
    }
    required = ("date", "particulars", "voucher_type", "voucher_no", "debit", "credit")
    if all(indexes[name] >= 0 for name in required):
        return indexes
    return None


def _extract_tally_against_ledger(values: list[Any], header_indexes: dict[str, int]) -> str:
    particulars_idx = header_indexes["particulars"]
    voucher_type_idx = header_indexes["voucher_type"]

    candidates: list[str] = []
    particulars = _stringify_cell(values[particulars_idx]) if particulars_idx < len(values) else ""
    particulars_key = _canonical_field_key(particulars)
    if particulars and particulars_key not in {"by", "to"}:
        candidates.append(particulars)

    span_start = particulars_idx + 1
    span_end = voucher_type_idx if voucher_type_idx > span_start else len(values)
    for idx in range(span_start, min(span_end, len(values))):
        candidate = _stringify_cell(values[idx])
        if candidate:
            candidates.append(candidate)

    if not candidates and particulars and particulars_key in {"by", "to"}:
        candidates.append(particulars)
    return " ".join(candidates).strip()


def _is_tally_ledger_noise_row(against_ledger: str, voucher_type: str, voucher_no: str) -> bool:
    joined_key = _canonical_field_key(" ".join([against_ledger, voucher_type, voucher_no]))
    if not joined_key:
        return False
    if "openingbalance" in joined_key or "closingbalance" in joined_key:
        return True
    if joined_key in {"total", "totals"}:
        return True
    return False


_TALLY_REF_TYPE_ALIASES: dict[str, str] = {
    "newref": "New Ref",
    "agstref": "Agst Ref",
    "agsref": "Ags Ref",
    "againstref": "Agst Ref",
    "againstreference": "Agst Ref",
    "oldref": "Old Ref",
    "onaccount": "On Account",
    "advance": "Advance",
}


def _normalize_tally_ref_type(value: Any) -> str:
    text = _stringify_cell(value)
    if not text:
        return ""
    key = _canonical_field_key(text)
    return _TALLY_REF_TYPE_ALIASES.get(key, text)


def _extract_tally_pre_voucher_values(values: list[Any], header_indexes: dict[str, int]) -> list[str]:
    particulars_idx = header_indexes["particulars"]
    voucher_type_idx = header_indexes["voucher_type"]
    span_start = particulars_idx + 1
    span_end = voucher_type_idx if voucher_type_idx > span_start else len(values)
    extracted: list[str] = []
    for idx in range(span_start, min(span_end, len(values))):
        text = _stringify_cell(values[idx])
        if text:
            extracted.append(text)
    return extracted


def _extract_tally_ref_amount_and_side(values: list[Any], header_indexes: dict[str, int]) -> tuple[float, str]:
    voucher_no_idx = header_indexes["voucher_no"]
    debit_idx = header_indexes["debit"]
    credit_idx = header_indexes["credit"]

    voucher_cell = values[voucher_no_idx] if voucher_no_idx < len(values) else None
    debit_cell = values[debit_idx] if debit_idx < len(values) else None
    credit_cell = values[credit_idx] if credit_idx < len(values) else None

    amount = _coerce_amount(voucher_cell)
    if abs(amount) < 1e-9:
        amount = _coerce_amount(debit_cell)
    if abs(amount) < 1e-9:
        amount = _coerce_amount(credit_cell)

    side = ""
    for cell in (debit_cell, credit_cell):
        token = _canonical_field_key(_stringify_cell(cell))
        if token in {"dr", "cr"}:
            side = token
            break
    return round(abs(amount), 2), side


def _extract_branch_hint(*values: Any) -> str:
    for value in values:
        text = _stringify_cell(value)
        if not text:
            continue
        if re.search(r"\bbranch\b", text, flags=re.IGNORECASE):
            return text
    return ""


def _looks_like_tally_voucher_type(value: Any) -> bool:
    key = _canonical_field_key(_stringify_cell(value))
    if not key:
        return False
    return key in {
        "journal",
        "payment",
        "receipt",
        "contra",
        "sales",
        "purchase",
        "debitnote",
        "creditnote",
        "debitnot",
        "creditnot",
    }


def _parse_tally_ledger_excel_rows(rows: Iterable[tuple[Any, ...]]) -> list[dict[str, Any]]:
    parsed_rows: list[dict[str, Any]] = []
    current_ledger_name = ""
    current_period_start = ""
    current_period_end = ""
    current_opening_balance: float | None = None
    current_closing_balance: float | None = None
    current_ledger_row_start = 0
    header_indexes: dict[str, int] | None = None
    detected_header = False
    current_voucher_base: dict[str, Any] | None = None
    current_voucher_refs: list[dict[str, Any]] = []
    current_voucher_narration_parts: list[str] = []
    last_single_cell_text = ""

    def _apply_ledger_balance_context(target: dict[str, Any]) -> None:
        if not isinstance(target, dict):
            return
        if current_period_start:
            target["opening_date"] = current_period_start
        if current_period_end:
            target["closing_date"] = current_period_end
        if current_opening_balance is not None:
            target["Opening balance"] = current_opening_balance
            target["opening_balance"] = current_opening_balance
        if current_closing_balance is not None:
            target["Closing balance"] = current_closing_balance
            target["closing_balance"] = current_closing_balance

    def _propagate_balance_context_to_current_ledger_rows() -> None:
        for row_payload in parsed_rows[current_ledger_row_start:]:
            _apply_ledger_balance_context(row_payload)

    def _extract_tally_balance_row_type(against_ledger_value: str, particulars_value: str, pre_voucher_values: list[str]) -> str:
        def _looks_like_balance_label(value: Any, label: str) -> bool:
            text = _stringify_cell(value)
            if not text:
                return False
            # Treat only explicit balance labels as balance rows and ignore
            # free-text continuation rows like "Paid Against Opening Balance".
            return bool(
                re.match(
                    rf"^\s*{label}\s*(?:$|[:\-]?\s*[0-9,().\-]+\s*(?:dr|cr)?\s*$)",
                    text,
                    flags=re.IGNORECASE,
                )
            )

        candidates: list[Any] = [particulars_value, against_ledger_value, *pre_voucher_values]
        if any(_looks_like_balance_label(candidate, "opening\\s*balance") for candidate in candidates):
            return "opening"
        if any(_looks_like_balance_label(candidate, "closing\\s*balance") for candidate in candidates):
            return "closing"
        return ""

    def _extract_tally_balance_row_amount(
        values: list[Any],
        indexes: dict[str, int],
        pre_voucher_values: list[str],
        balance_row_type: str,
        particulars_value: str,
        against_ledger_value: str,
    ) -> float:
        def _derive_side_from_amount_tokens(*token_values: Any) -> str:
            for token_value in token_values:
                text = _stringify_cell(token_value)
                if not text:
                    continue
                if abs(_coerce_amount(token_value)) <= 1e-9:
                    continue
                key = _canonical_field_key(text)
                if key.startswith("dr") or key.endswith("dr"):
                    return "to"
                if key.startswith("cr") or key.endswith("cr"):
                    return "by"
                if re.search(r"(^|[^a-z])dr($|[^a-z])", text, flags=re.IGNORECASE):
                    return "to"
                if re.search(r"(^|[^a-z])cr($|[^a-z])", text, flags=re.IGNORECASE):
                    return "by"
            return ""

        debit_value = 0.0
        credit_value = 0.0
        voucher_value = 0.0
        debit_idx = indexes.get("debit", -1)
        credit_idx = indexes.get("credit", -1)
        voucher_idx = indexes.get("voucher_no", -1)
        if 0 <= debit_idx < len(values):
            debit_value = abs(_coerce_amount(values[debit_idx]))
        if 0 <= credit_idx < len(values):
            credit_value = abs(_coerce_amount(values[credit_idx]))
        if 0 <= voucher_idx < len(values):
            voucher_value = abs(_coerce_amount(values[voucher_idx]))
        for value in pre_voucher_values:
            candidate = abs(_coerce_amount(value))
            if candidate > 0:
                voucher_value = candidate
                break

        raw_amount = 0.0
        if debit_value > 0 and credit_value <= 0:
            raw_amount = debit_value
        elif credit_value > 0 and debit_value <= 0:
            raw_amount = credit_value
        elif credit_value > 0:
            raw_amount = credit_value
        elif debit_value > 0:
            raw_amount = debit_value
        elif voucher_value > 0:
            raw_amount = voucher_value
        if raw_amount <= 0:
            return 0.0

        side_key = ""
        side_from_amount_tokens = False
        for side_candidate in [particulars_value, against_ledger_value, *pre_voucher_values]:
            side_token = _canonical_field_key(side_candidate)
            if side_token in {"to", "by"}:
                side_key = side_token
                break
        if side_key not in {"to", "by"}:
            voucher_cell = values[voucher_idx] if 0 <= voucher_idx < len(values) else None
            debit_cell = values[debit_idx] if 0 <= debit_idx < len(values) else None
            credit_cell = values[credit_idx] if 0 <= credit_idx < len(values) else None
            derived_side = _derive_side_from_amount_tokens(*pre_voucher_values, voucher_cell, debit_cell, credit_cell)
            if derived_side in {"to", "by"}:
                side_key = derived_side
                side_from_amount_tokens = True
        if side_key not in {"to", "by"}:
            if debit_value > 0 and credit_value <= 0:
                side_key = "to"
            elif credit_value > 0 and debit_value <= 0:
                side_key = "by"

        sign = 1.0
        if balance_row_type == "opening":
            # When side is explicitly encoded in an amount token (e.g. "4300065 Cr"),
            # trust that marker even if the token appears under the debit/credit column.
            if side_from_amount_tokens:
                sign = -1.0 if side_key == "by" else 1.0
            # Prefer explicit debit/credit columns when one side is populated:
            # debit => positive, credit => negative.
            elif debit_value > 0 and credit_value <= 0:
                sign = 1.0
            elif credit_value > 0 and debit_value <= 0:
                sign = -1.0
            # Fallback to displayed side (To=debit, By=credit).
            elif side_key == "by":
                sign = -1.0
        elif balance_row_type == "closing":
            # Closing balance is shown on the opposite side in Tally ledgers.
            if side_key == "to":
                sign = -1.0
            elif side_key == "by":
                sign = 1.0
            elif debit_value > 0 and credit_value <= 0:
                sign = -1.0
            elif credit_value > 0 and debit_value <= 0:
                sign = 1.0

        return round(raw_amount * sign, 2)

    def _flush_current_voucher() -> None:
        nonlocal current_voucher_base, current_voucher_refs, current_voucher_narration_parts
        if not current_voucher_base:
            return
        narration = " ".join([part for part in current_voucher_narration_parts if str(part).strip()]).strip()
        if current_voucher_refs:
            base_debit = round(_coerce_amount(current_voucher_base.get("Debit Amount", current_voucher_base.get("debit_amount", 0))), 2)
            base_credit = round(_coerce_amount(current_voucher_base.get("Credit Amount", current_voucher_base.get("credit_amount", 0))), 2)
            refs_total_debit = round(sum(_coerce_amount(ref.get("Debit Amount", ref.get("debit_amount", 0))) for ref in current_voucher_refs), 2)
            refs_total_credit = round(sum(_coerce_amount(ref.get("Credit Amount", ref.get("credit_amount", 0))) for ref in current_voucher_refs), 2)
            refs_match_base = (
                abs(base_debit - refs_total_debit) <= 0.01
                and abs(base_credit - refs_total_credit) <= 0.01
            )
            if refs_match_base:
                for ref in current_voucher_refs:
                    row_payload = {**current_voucher_base, **ref}
                    _apply_ledger_balance_context(row_payload)
                    if narration and not _stringify_cell(row_payload.get("narration", "")):
                        row_payload["Narration"] = narration
                        row_payload["narration"] = narration
                    parsed_rows.append(row_payload)
            else:
                row_payload = dict(current_voucher_base)
                _apply_ledger_balance_context(row_payload)
                if narration and not _stringify_cell(row_payload.get("narration", "")):
                    row_payload["Narration"] = narration
                    row_payload["narration"] = narration
                parsed_rows.append(row_payload)
        else:
            row_payload = dict(current_voucher_base)
            _apply_ledger_balance_context(row_payload)
            if narration and not _stringify_cell(row_payload.get("narration", "")):
                row_payload["Narration"] = narration
                row_payload["narration"] = narration
            parsed_rows.append(row_payload)
        current_voucher_base = None
        current_voucher_refs = []
        current_voucher_narration_parts = []

    def _start_current_voucher(
        accounting_date_value: str,
        voucher_type_value: str,
        voucher_no_value: str,
        debit_value: float,
        credit_value: float,
        against_ledger_value: str,
        ref_type_value: str,
        ref_no_value: str,
        narration_value: str,
    ) -> None:
        nonlocal current_voucher_base, current_voucher_refs, current_voucher_narration_parts
        branch_value = _extract_branch_hint(current_ledger_name, against_ledger_value)
        current_voucher_base = {
            "Accounting date": accounting_date_value,
            "Branch": branch_value,
            "Ledger name": current_ledger_name,
            "Against Ledger": against_ledger_value,
            "Voucher type": voucher_type_value,
            "Voucher Number": voucher_no_value,
            "Debit Amount": round(debit_value, 2),
            "Credit Amount": round(credit_value, 2),
            "Ref Type": ref_type_value,
            "Ref No": ref_no_value,
            "Narration": narration_value,
            "ledger_period_start": current_period_start,
            "ledger_period_end": current_period_end,
            # Keep legacy aliases for downstream compatibility.
            "partname/A/c name": against_ledger_value,
            "party_name": against_ledger_value,
            "branch": branch_value,
            "ref_type": ref_type_value,
            "ref_no": ref_no_value,
            "narration": narration_value,
            "reference": ref_no_value or voucher_no_value,
        }
        _apply_ledger_balance_context(current_voucher_base)
        current_voucher_refs = []
        current_voucher_narration_parts = []
        if narration_value:
            current_voucher_narration_parts.append(narration_value)

    for source_row in rows:
        values = list(source_row or [])
        if not values:
            continue

        non_empty_cells = [_stringify_cell(value) for value in values if _stringify_cell(value)]
        ledger_account_marker = _is_ledger_account_marker_row(values)
        if not ledger_account_marker and len(non_empty_cells) == 1:
            last_single_cell_text = non_empty_cells[0]

        detected_period = _extract_ledger_period_range_from_sheet_row(values)
        if detected_period:
            current_period_start, current_period_end = detected_period

        detected_ledger = _extract_ledger_name_from_sheet_row(values)
        if detected_ledger:
            _flush_current_voucher()
            current_ledger_name = detected_ledger
            current_opening_balance = None
            current_closing_balance = None
            current_ledger_row_start = len(parsed_rows)
            if not detected_period:
                current_period_start = ""
                current_period_end = ""
            continue

        if ledger_account_marker:
            candidate_ledger = str(last_single_cell_text or "").strip()
            candidate_key = _canonical_field_key(candidate_ledger)
            if candidate_ledger and candidate_key not in {"ledger", "ledgeraccount", "ledgerac"}:
                _flush_current_voucher()
                current_ledger_name = candidate_ledger
                current_opening_balance = None
                current_closing_balance = None
                current_ledger_row_start = len(parsed_rows)
                if not detected_period:
                    current_period_start = ""
                    current_period_end = ""
            continue

        maybe_header = _find_tally_ledger_header_indexes(values)
        if maybe_header:
            _flush_current_voucher()
            header_indexes = maybe_header
            detected_header = True
            continue

        if not header_indexes:
            continue

        date_text = _stringify_cell(values[header_indexes["date"]]) if header_indexes["date"] < len(values) else ""
        voucher_type = _stringify_cell(values[header_indexes["voucher_type"]]) if header_indexes["voucher_type"] < len(values) else ""
        voucher_no = _stringify_cell(values[header_indexes["voucher_no"]]) if header_indexes["voucher_no"] < len(values) else ""
        debit_amount = _coerce_amount(values[header_indexes["debit"]]) if header_indexes["debit"] < len(values) else 0.0
        credit_amount = _coerce_amount(values[header_indexes["credit"]]) if header_indexes["credit"] < len(values) else 0.0
        against_ledger = _extract_tally_against_ledger(values, header_indexes)
        pre_voucher_values = _extract_tally_pre_voucher_values(values, header_indexes)
        date_is_valid = bool(_parse_flexible_date(values[header_indexes["date"]]) if header_indexes["date"] < len(values) else None)

        ref_type_idx = header_indexes.get("ref_type", -1)
        ref_no_idx = header_indexes.get("ref_no", -1)
        narration_idx = header_indexes.get("narration", -1)
        ref_type = _normalize_tally_ref_type(values[ref_type_idx]) if 0 <= ref_type_idx < len(values) else ""
        ref_no = _stringify_cell(values[ref_no_idx]) if 0 <= ref_no_idx < len(values) else ""
        narration = _stringify_cell(values[narration_idx]) if 0 <= narration_idx < len(values) else ""
        particulars_value = _stringify_cell(values[header_indexes["particulars"]]) if header_indexes["particulars"] < len(values) else ""
        particulars_key = _canonical_field_key(particulars_value)
        particulars_ref_type = _TALLY_REF_TYPE_ALIASES.get(particulars_key, "")
        first_pre_voucher = pre_voucher_values[0] if pre_voucher_values else ""
        first_pre_key = _canonical_field_key(first_pre_voucher)
        balance_row_type = _extract_tally_balance_row_type(against_ledger, particulars_value, pre_voucher_values)
        if balance_row_type:
            _flush_current_voucher()
            balance_amount = _extract_tally_balance_row_amount(
                values,
                header_indexes,
                pre_voucher_values,
                balance_row_type,
                particulars_value,
                against_ledger,
            )
            # Keep explicit balance-section values even when amount is zero.
            # A zero opening/closing balance is still a valid uploaded balance.
            if balance_row_type == "opening":
                current_opening_balance = balance_amount
            elif balance_row_type == "closing":
                current_closing_balance = balance_amount
            _propagate_balance_context_to_current_ledger_rows()
            continue

        if current_voucher_base and not date_is_valid:
            has_amount = abs(debit_amount) > 1e-9 or abs(credit_amount) > 1e-9
            voucher_type_key = _canonical_field_key(voucher_type)
            voucher_no_key = _canonical_field_key(voucher_no)
            voucher_no_is_amount_token = bool(re.fullmatch(r"[0-9.,]+\s*(dr|cr)?", voucher_no.strip(), flags=re.IGNORECASE)) if voucher_no else False
            if (
                has_amount
                and _looks_like_tally_voucher_type(voucher_type)
                and bool(voucher_no)
                and voucher_no_key not in {"dr", "cr"}
                and not voucher_no_is_amount_token
            ):
                inherited_date = _normalize_ymd_date(
                    current_voucher_base.get("Accounting date", current_voucher_base.get("accounting_date", ""))
                )
                if inherited_date:
                    _flush_current_voucher()
                    _start_current_voucher(
                        inherited_date,
                        voucher_type,
                        voucher_no,
                        debit_amount,
                        credit_amount,
                        against_ledger,
                        ref_type,
                        ref_no or voucher_no,
                        narration,
                    )
                    continue

            if not ref_type and first_pre_key in _TALLY_REF_TYPE_ALIASES:
                ref_type = _normalize_tally_ref_type(first_pre_voucher)
            if not ref_type and particulars_ref_type:
                ref_type = particulars_ref_type
            if ref_type:
                if not ref_no:
                    if particulars_ref_type and pre_voucher_values:
                        ref_no = pre_voucher_values[0]
                    else:
                        ref_no = pre_voucher_values[1] if len(pre_voucher_values) > 1 else ""
                if not ref_no and pre_voucher_values and first_pre_key not in _TALLY_REF_TYPE_ALIASES:
                    ref_no = pre_voucher_values[0]
                if not ref_no:
                    voucher_cell_value = _stringify_cell(values[header_indexes["voucher_no"]]) if header_indexes["voucher_no"] < len(values) else ""
                    if _canonical_field_key(voucher_cell_value) not in {"dr", "cr"}:
                        ref_no = voucher_cell_value
                ref_amount, ref_side = _extract_tally_ref_amount_and_side(values, header_indexes)
                base_debit = _coerce_amount(current_voucher_base.get("Debit Amount", current_voucher_base.get("debit_amount", 0)))
                base_credit = _coerce_amount(current_voucher_base.get("Credit Amount", current_voucher_base.get("credit_amount", 0)))
                if not ref_side:
                    if abs(base_debit) > 1e-9 and abs(base_credit) < 1e-9:
                        ref_side = "dr"
                    elif abs(base_credit) > 1e-9 and abs(base_debit) < 1e-9:
                        ref_side = "cr"
                ref_debit = round(ref_amount if ref_side == "dr" else 0.0, 2)
                ref_credit = round(ref_amount if ref_side == "cr" else 0.0, 2)
                ref_payload: dict[str, Any] = {
                    "Ref Type": ref_type,
                    "Ref No": ref_no,
                    "ref_type": ref_type,
                    "ref_no": ref_no,
                    "reference": ref_no or str(current_voucher_base.get("reference", "") or ""),
                }
                if ref_amount > 0:
                    ref_payload["Debit Amount"] = ref_debit
                    ref_payload["Credit Amount"] = ref_credit
                    ref_payload["debit_amount"] = ref_debit
                    ref_payload["credit_amount"] = ref_credit
                current_voucher_refs.append(ref_payload)
                continue

            has_voucher_identity = (
                (bool(voucher_type) and voucher_type_key not in {"dr", "cr"})
                or (bool(voucher_no) and voucher_no_key not in {"dr", "cr"})
            )
            looks_like_continuation_voucher = (
                has_amount
                and has_voucher_identity
                and not ref_type
                and not particulars_ref_type
                and first_pre_key not in _TALLY_REF_TYPE_ALIASES
            )
            if looks_like_continuation_voucher:
                inherited_date = _normalize_ymd_date(
                    current_voucher_base.get("Accounting date", current_voucher_base.get("accounting_date", ""))
                )
                resolved_voucher_type = voucher_type or str(current_voucher_base.get("Voucher type", "") or "").strip()
                resolved_voucher_no = voucher_no or str(current_voucher_base.get("Voucher Number", "") or "").strip()
                resolved_ref_no = ref_no or resolved_voucher_no
                if inherited_date and (resolved_voucher_type or resolved_voucher_no):
                    _flush_current_voucher()
                    _start_current_voucher(
                        inherited_date,
                        resolved_voucher_type,
                        resolved_voucher_no,
                        debit_amount,
                        credit_amount,
                        against_ledger,
                        ref_type,
                        resolved_ref_no,
                        narration,
                    )
                    continue

            if not narration:
                maybe_narration = " ".join(pre_voucher_values).strip()
                if maybe_narration:
                    narration = maybe_narration
            if narration and first_pre_key not in {"openingbalance", "closingbalance", "total", "totals"}:
                current_voucher_narration_parts.append(narration)
                continue

        if _is_tally_ledger_noise_row(against_ledger, voucher_type, voucher_no):
            _flush_current_voucher()
            continue
        if not date_is_valid:
            continue
        if abs(debit_amount) < 1e-9 and abs(credit_amount) < 1e-9:
            continue
        if not (voucher_type or voucher_no):
            continue

        _flush_current_voucher()
        _start_current_voucher(
            _normalize_ymd_date(date_text),
            voucher_type,
            voucher_no,
            debit_amount,
            credit_amount,
            against_ledger,
            ref_type,
            ref_no,
            narration,
        )

    _flush_current_voucher()
    if not detected_header:
        return []
    return parsed_rows


def _parse_tabular_excel_rows(rows: list[tuple[Any, ...]], header_row_index: int = 0) -> list[dict[str, Any]]:
    if not rows:
        return []
    safe_index = max(0, min(header_row_index, len(rows) - 1))
    headers = [_stringify_cell(h) for h in rows[safe_index]]
    header_keys = [_canonical_field_key(h) for h in headers if _canonical_field_key(h)]
    out: list[dict[str, Any]] = []
    for r in rows[safe_index + 1 :]:
        row_texts = [_stringify_cell(v) for v in r]
        if not any(row_texts):
            continue
        row_keys = [_canonical_field_key(text) for text in row_texts if _canonical_field_key(text)]
        if header_keys and row_keys:
            overlap = sum(1 for key in row_keys if key in header_keys)
            if overlap >= max(2, len(row_keys) // 2):
                # Skip repeated header rows inside the sheet body.
                continue
        item: dict[str, Any] = {}
        has_value = False
        for idx, header in enumerate(headers):
            if not header:
                continue
            value = _json_safe(r[idx] if idx < len(r) else None)
            item[header] = value
            if _has_value(value):
                has_value = True
        if has_value:
            out.append(item)
    return out


def _parse_tabular_excel_rows_iter(rows_iter: Iterable[tuple[Any, ...]]) -> list[dict[str, Any]]:
    iterator = iter(rows_iter)
    try:
        first_row = next(iterator)
    except StopIteration:
        return []

    headers = [_stringify_cell(h) for h in first_row]
    header_keys = [_canonical_field_key(h) for h in headers if _canonical_field_key(h)]
    out: list[dict[str, Any]] = []

    for r in iterator:
        row_texts = [_stringify_cell(v) for v in r]
        if not any(row_texts):
            continue
        row_keys = [_canonical_field_key(text) for text in row_texts if _canonical_field_key(text)]
        if header_keys and row_keys:
            overlap = sum(1 for key in row_keys if key in header_keys)
            if overlap >= max(2, len(row_keys) // 2):
                continue
        item: dict[str, Any] = {}
        has_value = False
        for idx, header in enumerate(headers):
            if not header:
                continue
            value = _json_safe(r[idx] if idx < len(r) else None)
            item[header] = value
            if _has_value(value):
                has_value = True
        if has_value:
            out.append(item)
    return out


def _find_chart_of_accounts_header_row_index(rows: list[tuple[Any, ...]]) -> int:
    if not rows:
        return 0
    required_groups = [
        {"ledgername", "booksledgername", "tdsledgername"},
        {"hierarchy", "groupname", "parentgroup"},
    ]
    optional_groups = [
        {"pan"},
        {"gstin"},
        {"tan"},
        {"branch", "branchname", "tallybranch"},
    ]
    best_index = 0
    best_required = -1
    best_optional = -1
    scan_limit = min(len(rows), 30)
    for row_index in range(scan_limit):
        keys = {
            _canonical_field_key(_stringify_cell(value))
            for value in rows[row_index]
            if _canonical_field_key(_stringify_cell(value))
        }
        if not keys:
            continue
        required_hits = sum(1 for group in required_groups if any(alias in keys for alias in group))
        optional_hits = sum(1 for group in optional_groups if any(alias in keys for alias in group))
        if required_hits > best_required or (required_hits == best_required and optional_hits > best_optional):
            best_index = row_index
            best_required = required_hits
            best_optional = optional_hits
    if best_required <= 0:
        return 0
    return best_index


def _apply_default_branch_to_rows(
    rows: list[dict[str, Any]],
    branch_name: str | None = None,
    overwrite_existing: bool = False,
) -> list[dict[str, Any]]:
    default_branch = str(branch_name or "").strip()
    if not default_branch:
        return rows
    out: list[dict[str, Any]] = []
    for row in rows:
        item = dict(row or {})
        existing_branch = str(
            _payload_find_value(
                item,
                ["branch", "Branch", "branch_name", "Branch Name", "branch name", "tally_branch", "Tally Branch"],
                "",
            )
            or ""
        ).strip()
        if overwrite_existing or not existing_branch:
            item["branch"] = default_branch
            item["Branch Name"] = default_branch
        out.append(item)
    return out


def _parse_file_rows(
    file_name: str,
    raw: bytes,
    ingestion_type: str | None = None,
    branch_name: str | None = None,
) -> list[dict[str, Any]]:
    lower_name = file_name.lower()
    if lower_name.endswith(".zip"):
        try:
            with zipfile.ZipFile(BytesIO(raw)) as zf:
                names = [n for n in zf.namelist() if not n.endswith("/")]
                preferred = [n for n in names if n.lower().endswith(".tds")]
                fallback = [n for n in names if n.lower().endswith(".txt") or n.lower().endswith(".csv")]
                pick = (preferred or fallback or [None])[0]
                if not pick:
                    raise HTTPException(status_code=400, detail="ZIP does not contain a supported TRACES file (.tds/.txt/.csv)")
                inner_raw = zf.read(pick)
                if pick.lower().endswith(".tds") or pick.lower().endswith(".txt"):
                    text = inner_raw.decode("utf-8", errors="ignore")
                    parsed = _parse_traces_tds_rows(text)
                    return parsed.get("preview_rows", [])
                text = inner_raw.decode("utf-8", errors="ignore")
                sample = text.splitlines()[0] if text.splitlines() else ""
                delimiter = "|" if sample.count("|") > sample.count(",") else ","
                reader = DictReader(StringIO(text), delimiter=delimiter)
                return [dict(row) for row in reader]
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="Invalid ZIP file") from exc
    if lower_name.endswith(".tds"):
        text = raw.decode("utf-8", errors="ignore")
        parsed = _parse_traces_tds_rows(text)
        return parsed.get("preview_rows", [])
    if lower_name.endswith(".csv"):
        text = raw.decode("utf-8", errors="ignore")
        sample = text.splitlines()[0] if text.splitlines() else ""
        delimiter = "|" if sample.count("|") > sample.count(",") else ","
        reader = DictReader(StringIO(text), delimiter=delimiter)
        parsed_rows = [dict(row) for row in reader]
        if ingestion_type == "ledger":
            return _apply_default_branch_to_rows(parsed_rows, branch_name, overwrite_existing=True)
        if ingestion_type == "chart_of_accounts":
            return _apply_default_branch_to_rows(parsed_rows, branch_name)
        return parsed_rows
    if lower_name.endswith(".xlsx") or lower_name.endswith(".xlsm") or lower_name.endswith(".xls"):
        wb = load_workbook(filename=BytesIO(raw), read_only=True, data_only=True)
        try:
            ws = wb.active
            if ingestion_type == "ledger":
                # Parse in streaming mode first to avoid materializing the entire sheet
                # for large ledger uploads.
                parsed_tally = _parse_tally_ledger_excel_rows(ws.iter_rows(values_only=True))
                if parsed_tally:
                    return _apply_default_branch_to_rows(parsed_tally, branch_name, overwrite_existing=True)
            elif ingestion_type == "chart_of_accounts":
                rows = list(ws.iter_rows(values_only=True))
                header_row_index = _find_chart_of_accounts_header_row_index(rows)
                parsed_rows = _parse_tabular_excel_rows(rows, header_row_index=header_row_index)
                return _apply_default_branch_to_rows(parsed_rows, branch_name)
            else:
                return _parse_tabular_excel_rows_iter(ws.iter_rows(values_only=True))
        finally:
            try:
                wb.close()
            except Exception:
                pass

        if ingestion_type == "ledger":
            # Fallback for non-Tally tabular sheets: reopen and parse streamingly.
            wb_fallback = load_workbook(filename=BytesIO(raw), read_only=True, data_only=True)
            try:
                ws_fallback = wb_fallback.active
                parsed_rows = _parse_tabular_excel_rows_iter(ws_fallback.iter_rows(values_only=True))
                return _apply_default_branch_to_rows(parsed_rows, branch_name, overwrite_existing=True)
            finally:
                try:
                    wb_fallback.close()
                except Exception:
                    pass
    raise HTTPException(status_code=400, detail="Unsupported file type. Use CSV, Excel, or .tds")


def _parse_traces_payload(file_name: str, raw: bytes) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    lower_name = file_name.lower()
    if lower_name.endswith(".tds") or lower_name.endswith(".txt"):
        text = raw.decode("utf-8", errors="ignore")
        parsed = _parse_traces_tds_rows(text)
        structured = {
            "file_header": parsed.get("file_header", {}),
            "batch_header": parsed.get("batch_header", {}),
            "challans": parsed.get("challans", []),
            "summary": parsed.get("summary", {}),
            "warnings": parsed.get("warnings", []),
            "detected_sample": parsed.get("detected_sample", []),
        }
        return parsed.get("preview_rows", []), structured
    if lower_name.endswith(".zip"):
        try:
            with zipfile.ZipFile(BytesIO(raw)) as zf:
                names = [n for n in zf.namelist() if not n.endswith("/")]
                target = next((n for n in names if n.lower().endswith(".tds")), None) or next((n for n in names if n.lower().endswith(".txt")), None)
                if not target:
                    rows = _parse_file_rows(file_name, raw)
                    return rows, {"file_header": {}, "batch_header": {}, "challans": [], "summary": {}, "warnings": []}
                text = zf.read(target).decode("utf-8", errors="ignore")
                parsed = _parse_traces_tds_rows(text)
                structured = {
                    "file_header": parsed.get("file_header", {}),
                    "batch_header": parsed.get("batch_header", {}),
                    "challans": parsed.get("challans", []),
                    "summary": parsed.get("summary", {}),
                    "warnings": parsed.get("warnings", []),
                    "detected_sample": parsed.get("detected_sample", []),
                }
                return parsed.get("preview_rows", []), structured
        except zipfile.BadZipFile:
            rows = _parse_file_rows(file_name, raw)
            return rows, {"file_header": {}, "batch_header": {}, "challans": [], "summary": {}, "warnings": []}
    rows = _parse_file_rows(file_name, raw)
    return rows, {"file_header": {}, "batch_header": {}, "challans": [], "summary": {}, "warnings": []}


def _row_hash(parts: list[Any]) -> str:
    raw = "|".join(str(x or "").strip().lower() for x in parts)
    return sha1(raw.encode("utf-8")).hexdigest()[:20]


def _normalize_identity_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())


def _transaction_identity_fields(payload: dict[str, Any]) -> dict[str, str]:
    source = payload if isinstance(payload, dict) else {}
    accounting_date = _normalize_ymd_date(
        _payload_find_value(source, ["accounting_date", "Accounting date", "acounting date", "Accounted Date", "accounted_date"])
    )
    vch_typ = _normalize_identity_text(
        _payload_find_value(source, ["vch_typ", "vch typ", "voucher_type", "voucher type"], "")
    )
    voucher_no = _normalize_identity_text(
        _payload_find_value(
            source,
            ["voucher_no", "voucher no", "voucher ref no", "vch no", "invoice_no", "invoice no", "invoice number"],
            "",
        )
    )
    party_name = _normalize_identity_text(
        _payload_find_value(
            source,
            ["party_ledger_name", "Party Ledger Name", "party_name", "party name", "vendor_name", "vendor name", "deductee_name", "Deductee name"],
            "",
        )
    )
    party_pan = _normalize_pan(
        _payload_find_value(source, ["party_pan", "party pan", "Party PAN", "vendor_pan", "pan", "PAN"], "")
    )
    return {
        "accounting_date": accounting_date,
        "vch_typ": vch_typ,
        "voucher_no": voucher_no,
        "party_name": party_name,
        "party_pan": party_pan,
    }


def _truncate_record_key(value: Any, max_length: int = 128) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if len(text) <= max_length:
        return text
    digest = sha1(text.encode("utf-8")).hexdigest()[:12]
    keep = max(0, max_length - len(digest) - 1)
    head = text[:keep].rstrip()
    return f"{head}-{digest}" if head else digest


def _compose_transaction_identity(payload: dict[str, Any], fallback: str = "") -> tuple[str, dict[str, str]]:
    identity = _transaction_identity_fields(payload)
    ordered = [
        identity["accounting_date"],
        identity["vch_typ"],
        identity["voucher_no"],
        identity["party_name"],
        identity["party_pan"],
    ]
    transaction_id = " | ".join([part for part in ordered if part]).strip()
    if not transaction_id:
        transaction_id = _normalize_identity_text(fallback)
    return transaction_id, identity


def _ledger_identity_fields(payload: dict[str, Any]) -> dict[str, Any]:
    source = payload if isinstance(payload, dict) else {}
    accounting_date = _normalize_ymd_date(
        _payload_find_value(source, ["accounting_date", "Accounting date", "acounting date", "date", "voucher_date", "accounted_date"])
    )
    voucher_type = _normalize_identity_text(
        _payload_find_value(source, ["voucher_type", "Voucher type", "vch_typ", "vch typ", "Vch Type"], "")
    )
    voucher_no = _normalize_identity_text(
        _payload_find_value(
            source,
            [
                "voucher_no",
                "Voucher Number",
                "voucher number",
                "vch no",
                "Vch No",
                "Vch No.",
                "ref_no",
                "Ref No",
                "ref no",
                "reference no",
                "reference number",
                "reference",
                "id",
            ],
            "",
        )
    )
    ref_type = _normalize_identity_text(
        _payload_find_value(
            source,
            ["ref_type", "Ref Type", "ref type", "reference_type", "reference type", "bill_ref_type", "bill ref type"],
            "",
        )
    )
    ref_no = _normalize_identity_text(
        _payload_find_value(
            source,
            ["ref_no", "Ref No", "ref no", "reference_no", "reference no", "reference number", "ref number", "bill ref no"],
            "",
        )
    )
    branch = _normalize_identity_text(
        _payload_find_value(
            source,
            ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"],
            "",
        )
    )
    if not branch:
        branch = _normalize_identity_text(
            _extract_branch_hint(
                _payload_find_value(
                    source,
                    ["books_ledger_name", "TDS Ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"],
                    "",
                ),
                _payload_find_value(
                    source,
                    ["against_ledger", "Against Ledger", "against ledger", "particulars", "Particulars", "party_name", "partname/A/c name"],
                    "",
                ),
            )
        )
    ledger_name = _normalize_identity_text(
        _payload_find_value(
            source,
            ["books_ledger_name", "TDS Ledger name", "tds ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"],
            "",
        )
    )
    against_ledger = _normalize_identity_text(
        _payload_find_value(
            source,
            ["against_ledger", "Against Ledger", "against ledger", "particulars", "Particulars", "party_name", "partname/A/c name"],
            "",
        )
    )
    party_pan = _normalize_pan(_payload_find_value(source, ["party_pan", "Party PAN", "pan", "PAN"], ""))
    debit_amount = round(_safe_float(_payload_find_value(source, ["debit_amount", "Debit Amount", "debit"], 0)), 2)
    credit_amount = round(_safe_float(_payload_find_value(source, ["credit_amount", "Credit Amount", "credit"], 0)), 2)
    amount = _safe_float(_payload_find_value(source, ["amount", "Amount"], debit_amount - credit_amount))
    if abs(amount) < 1e-9:
        if abs(debit_amount) > 1e-9 and abs(credit_amount) < 1e-9:
            amount = debit_amount
        elif abs(credit_amount) > 1e-9 and abs(debit_amount) < 1e-9:
            amount = -credit_amount
    amount = round(amount, 2)
    against_invoice_no = _normalize_identity_text(
        _payload_find_value(
            source,
            ["against_invoice_no", "against INvoice no", "against Invoice no", "against invoice number", "invoice_no", "Invoice no"],
            "",
        )
    )
    against_invoice_date = _normalize_ymd_date(
        _payload_find_value(source, ["against_invoice_date", "against Invoice date", "invoice_date", "Invoice date"], "")
    )
    entry_type = _normalize_identity_text(_payload_find_value(source, ["entry_type", "manual_classification", "tagging", "Tagging"], ""))
    return {
        "accounting_date": accounting_date,
        "voucher_type": voucher_type,
        "voucher_no": voucher_no,
        "ref_type": ref_type,
        "ref_no": ref_no,
        "branch": branch,
        "ledger_name": ledger_name,
        "against_ledger": against_ledger,
        "party_pan": party_pan,
        "debit_amount": debit_amount,
        "credit_amount": credit_amount,
        "amount": amount,
        "against_invoice_no": against_invoice_no,
        "against_invoice_date": against_invoice_date,
        "entry_type": entry_type,
    }


def _compose_ledger_identity(payload: dict[str, Any], fallback: str = "") -> tuple[str, dict[str, Any]]:
    identity = _ledger_identity_fields(payload)
    ordered = [
        identity["accounting_date"],
        identity["voucher_type"],
        identity["voucher_no"],
        identity["ref_type"],
        identity["ref_no"],
        identity["branch"],
        identity["ledger_name"],
        identity["against_ledger"],
        f"{identity['debit_amount']:.2f}",
        f"{identity['credit_amount']:.2f}",
        identity["party_pan"],
        identity["against_invoice_no"],
        identity["against_invoice_date"],
    ]
    ledger_id = " | ".join([str(part).strip() for part in ordered if str(part).strip()]).strip()
    if not ledger_id:
        ledger_id = _normalize_identity_text(fallback)
    return ledger_id, identity


def _resolve_ledger_record_key(payload: dict[str, Any], fallback: str = "") -> tuple[str, dict[str, Any]]:
    source = dict(payload or {})
    explicit_key = str(source.get("record_key") or "").strip()
    if explicit_key:
        key = _truncate_record_key(explicit_key, max_length=128)
        _, identity = _compose_ledger_identity(source, fallback=key or fallback)
        return key or _truncate_record_key(fallback, max_length=128), identity
    ledger_id, identity = _compose_ledger_identity(source, fallback=fallback)
    key = _truncate_record_key(ledger_id, max_length=128) or _truncate_record_key(fallback, max_length=128)
    return key, identity


def clean_value(value: Any) -> str | None:
    value = str(value or "").replace("\ufeff", "").strip().strip('"').strip("'")
    if value == "":
        return None
    return value


def clean_number(value: Any) -> float:
    value = clean_value(value)
    if value is None:
        return 0.0
    try:
        return float(str(value).replace(",", "").lstrip("0") or "0")
    except Exception:
        return 0.0


def clean_date(value: Any) -> str | None:
    value = clean_value(value)
    if not value:
        return None
    if len(value) == 8 and value.isdigit():
        return f"{value[0:2]}-{value[2:4]}-{value[4:8]}"
    return value


def detect_record_type(fields: list[Any]) -> str | None:
    if len(fields) > 1:
        value = str(fields[1] or "").replace("\ufeff", "").strip().upper()
        if value in {"FH", "BH", "CD", "DD"}:
            return value
    for value in fields[:8]:
        v = str(value or "").replace("\ufeff", "").strip().upper()
        if v in {"FH", "BH", "CD", "DD"}:
            return v
    return None


def _parse_traces_tds_rows(text: str) -> dict[str, Any]:
    if not text or not text.strip():
        raise HTTPException(status_code=400, detail="Uploaded TRACES file is empty.")

    lines = text.splitlines()

    file_header: dict[str, Any] = {}
    batch_header: dict[str, Any] = {}
    challans: list[dict[str, Any]] = []
    preview_rows: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    detected_types: list[str] = []
    current_challan: dict[str, Any] | None = None

    summary = {
        "total_lines": len(lines),
        "detected_fh": 0,
        "detected_bh": 0,
        "detected_cd": 0,
        "detected_dd": 0,
        "total_challans": 0,
        "total_deductees": 0,
        "total_tax_amount": 0.0,
        "warnings": warnings,
    }

    for row_number, line in enumerate(lines, start=1):
        if not line.strip():
            continue

        fields = [field.strip() for field in line.rstrip("\n").split("^")]
        if len(fields) > 1 and str(fields[1]).strip().upper().startswith("CD("):
            continue

        record_type = detect_record_type(fields)
        if not record_type:
            if len(fields) > 1:
                warnings.append({
                    "row_number": row_number,
                    "message": "Unknown TRACES record type",
                    "sample": line[:120],
                })
            continue

        detected_types.append(record_type)

        if record_type == "FH":
            summary["detected_fh"] += 1
            file_header = {
                "line_no": clean_value(fields[0]) if len(fields) > 0 else None,
                "record_type": "FH",
                "file_type": clean_value(fields[2]) if len(fields) > 2 else None,
                "upload_type": clean_value(fields[3]) if len(fields) > 3 else None,
                "date": clean_date(fields[4]) if len(fields) > 4 else None,
                "raw": fields,
            }
        elif record_type == "BH":
            summary["detected_bh"] += 1
            batch_header = {
                "line_no": clean_value(fields[0]) if len(fields) > 0 else None,
                "record_type": "BH",
                "return_type": clean_value(fields[4]) if len(fields) > 4 else None,
                "tan": clean_value(fields[12]) if len(fields) > 12 else None,
                "pan": clean_value(fields[14]) if len(fields) > 14 else None,
                "assessment_year": clean_value(fields[15]) if len(fields) > 15 else None,
                "financial_year": clean_value(fields[16]) if len(fields) > 16 else None,
                "quarter": clean_value(fields[17]) if len(fields) > 17 else None,
                "deductor_name": clean_value(fields[18]) if len(fields) > 18 else None,
                "email": clean_value(fields[27]) if len(fields) > 27 else None,
                "mobile": clean_value(fields[29]) if len(fields) > 29 else None,
                "responsible_person": clean_value(fields[32]) if len(fields) > 32 else None,
                "responsible_person_designation": clean_value(fields[33]) if len(fields) > 33 else None,
                "raw": fields,
            }
        elif record_type == "CD":
            summary["detected_cd"] += 1
            current_challan = {
                "line_no": clean_value(fields[0]) if len(fields) > 0 else None,
                "record_type": "CD",
                "batch_no": clean_value(fields[2]) if len(fields) > 2 else None,
                "challan_serial_index": clean_value(fields[3]) if len(fields) > 3 else None,
                "deductee_count": clean_number(fields[4]) if len(fields) > 4 else 0,
                "challan_no": clean_value(fields[11]) if len(fields) > 11 else None,
                "bsr_code": clean_value(fields[15]) if len(fields) > 15 else None,
                "challan_date": clean_date(fields[17]) if len(fields) > 17 else None,
                "tds_amount": clean_number(fields[21]) if len(fields) > 21 else 0.0,
                "surcharge": clean_number(fields[22]) if len(fields) > 22 else 0.0,
                "cess": clean_number(fields[23]) if len(fields) > 23 else 0.0,
                "interest": clean_number(fields[24]) if len(fields) > 24 else 0.0,
                "fee": clean_number(fields[25]) if len(fields) > 25 else 0.0,
                "total_tax_deposit": clean_number(fields[28]) if len(fields) > 28 else 0.0,
                "raw": fields,
                "deductees": [],
            }
            challans.append(current_challan)
        elif record_type == "DD":
            summary["detected_dd"] += 1
            if current_challan is None:
                warnings.append({
                    "row_number": row_number,
                    "message": "DD record found before any CD challan record",
                })
                continue
            deductee = {
                "line_no": clean_value(fields[0]) if len(fields) > 0 else None,
                "record_type": "DD",
                "batch_no": clean_value(fields[2]) if len(fields) > 2 else None,
                "challan_serial_index": clean_value(fields[3]) if len(fields) > 3 else None,
                "deductee_serial_no": clean_value(fields[4]) if len(fields) > 4 else None,
                "deductee_code": clean_value(fields[7]) if len(fields) > 7 else None,
                "pan": clean_value(fields[9]) if len(fields) > 9 else None,
                "deductee_name": clean_value(fields[12]) if len(fields) > 12 else None,
                "tds_amount": clean_number(fields[13]) if len(fields) > 13 else 0.0,
                "surcharge": clean_number(fields[14]) if len(fields) > 14 else 0.0,
                "cess": clean_number(fields[15]) if len(fields) > 15 else 0.0,
                "total_tax_deducted": clean_number(fields[16]) if len(fields) > 16 else 0.0,
                "total_tax_deposited": clean_number(fields[18]) if len(fields) > 18 else 0.0,
                "payment_amount": clean_number(fields[21]) if len(fields) > 21 else 0.0,
                "payment_date": clean_date(fields[22]) if len(fields) > 22 else None,
                "deduction_date": clean_date(fields[23]) if len(fields) > 23 else None,
                "deposit_date": clean_date(fields[24]) if len(fields) > 24 else None,
                "rate": clean_number(fields[25]) if len(fields) > 25 else 0.0,
                "section_code": clean_value(fields[33]) if len(fields) > 33 else None,
                "raw": fields,
            }
            current_challan["deductees"].append(deductee)
            preview_rows.append({
                "tan": batch_header.get("tan"),
                "financial_year": batch_header.get("financial_year"),
                "assessment_year": batch_header.get("assessment_year"),
                "quarter": batch_header.get("quarter"),
                "return_type": batch_header.get("return_type"),
                "deductor_name": batch_header.get("deductor_name"),
                "challan_no": current_challan.get("challan_no"),
                "bsr_code": current_challan.get("bsr_code"),
                "challan_date": current_challan.get("challan_date"),
                "deductee_pan": deductee.get("pan"),
                "deductee_name": deductee.get("deductee_name"),
                "section_code": deductee.get("section_code"),
                "payment_amount": deductee.get("payment_amount"),
                "tds_amount": deductee.get("tds_amount"),
                "total_tax_deducted": deductee.get("total_tax_deducted"),
                "total_tax_deposited": deductee.get("total_tax_deposited"),
                "payment_date": deductee.get("payment_date"),
                "deduction_date": deductee.get("deduction_date"),
                "deposit_date": deductee.get("deposit_date"),
                "rate": deductee.get("rate"),
            })

    summary["total_challans"] = len(challans)
    summary["total_deductees"] = sum(len(challan["deductees"]) for challan in challans)
    summary["total_tax_amount"] = round(sum(row.get("total_tax_deducted") or 0 for row in preview_rows), 2)

    logger.info("TRACES parse summary: %s", summary)
    logger.info("First detected TRACES record types: %s", detected_types[:10])

    if summary["detected_cd"] == 0 and summary["detected_dd"] == 0:
        raise HTTPException(
            status_code=400,
            detail="No valid TRACES records found. This file may be encrypted, invalid, or not a raw NSDL/TRACES .tds text file.",
        )

    return {
        "file_header": file_header,
        "batch_header": batch_header,
        "challans": challans,
        "preview_rows": preview_rows,
        "summary": summary,
        "warnings": warnings,
        "detected_sample": detected_types[:10],
    }


def _flatten_traces(structured_json: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    batch_header = structured_json.get("batch_header") or {}
    for idx, challan_item in enumerate(structured_json.get("challans") or [], start=1):
        challan_details = challan_item.get("challan_details") or challan_item
        deductees = challan_item.get("deductees") or []
        for d_idx, deductee in enumerate(deductees, start=1):
            pan = _normalize_pan(deductee.get("pan") or deductee.get("deductee_pan"))
            challan_no = str(challan_details.get("challan_no") or f"CHALLAN-{idx}")
            rows.append(
                {
                    "record_type": "DD",
                    "record_key": f"{challan_no}-{pan or 'NOPAN'}-{d_idx}",
                    "pan": pan,
                    "deductee_name": deductee.get("deductee_name"),
                    "section": deductee.get("section") or deductee.get("section_code"),
                    "transaction_date": deductee.get("transaction_date") or deductee.get("deduction_date"),
                    "deduction_amount": _safe_float(deductee.get("payment_amount"), _safe_float(deductee.get("deduction_amount"))),
                    "traces_tds": _safe_float(deductee.get("total_tax_deducted"), _safe_float(deductee.get("tds_amount"))),
                    "challan_no": challan_details.get("challan_no"),
                    "booking_date": challan_details.get("challan_date") or challan_details.get("booking_date"),
                    "bsr_code": challan_details.get("bsr_code"),
                    "challan_serial_no": challan_details.get("challan_serial_no") or challan_details.get("challan_serial_index"),
                    "batch_tan": challan_details.get("batch_tan") or batch_header.get("tan"),
                    "deductor_name": challan_details.get("deductor_name") or batch_header.get("deductor_name"),
                    "financial_year": batch_header.get("financial_year"),
                    "assessment_year": batch_header.get("assessment_year"),
                    "quarter": batch_header.get("quarter"),
                    "return_type": batch_header.get("return_type"),
                }
            )
    return rows


def _traces_collect_sheet_columns(rows: list[dict[str, Any]], preferred: list[str]) -> list[str]:
    columns: list[str] = []
    seen: set[str] = set()

    def _register(key: Any) -> None:
        text = str(key or "").strip()
        if not text or text in seen:
            return
        seen.add(text)
        columns.append(text)

    for key in preferred:
        _register(key)

    for row in rows:
        if not isinstance(row, dict):
            continue
        for key in row.keys():
            _register(key)
    return columns


def _traces_append_sheet_rows(
    workbook: Workbook,
    sheet_name: str,
    rows: list[dict[str, Any]],
    preferred_columns: list[str],
) -> None:
    worksheet = workbook.create_sheet(title=sheet_name)
    columns = _traces_collect_sheet_columns(rows, preferred_columns)
    if not columns:
        columns = ["value"]
    worksheet.append([_coerce_export_cell_value(col, for_excel=True) for col in columns])
    for row in rows:
        payload = row if isinstance(row, dict) else {}
        worksheet.append([_coerce_export_cell_value(payload.get(col, ""), for_excel=True) for col in columns])


def _traces_sections_from_structured(structured_json: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    structured = _payload_as_dict(structured_json)
    batch_header = _payload_as_dict(structured.get("batch_header"))
    file_header = _payload_as_dict(structured.get("file_header"))

    deductor_row: dict[str, Any] = {}
    for key, value in batch_header.items():
        key_text = str(key or "").strip()
        if key_text:
            deductor_row[key_text] = value
    for key, value in file_header.items():
        key_text = str(key or "").strip()
        if not key_text:
            continue
        file_key = f"file_{key_text}"
        if file_key not in deductor_row:
            deductor_row[file_key] = value

    deductor_rows: list[dict[str, Any]] = [deductor_row] if deductor_row else []
    challan_rows: list[dict[str, Any]] = []
    deduction_rows: list[dict[str, Any]] = []

    challans = structured.get("challans")
    if isinstance(challans, list):
        for challan_item in challans:
            challan_payload = _payload_as_dict(challan_item)
            if not challan_payload:
                continue

            challan_details = _payload_as_dict(challan_payload.get("challan_details"))
            challan_row: dict[str, Any] = dict(challan_details)
            for key, value in challan_payload.items():
                key_text = str(key or "").strip()
                if not key_text or key_text in {"challan_details", "deductees"}:
                    continue
                if key_text not in challan_row:
                    challan_row[key_text] = value
            for key, value in batch_header.items():
                key_text = str(key or "").strip()
                if key_text and key_text not in challan_row:
                    challan_row[key_text] = value

            deductees = challan_payload.get("deductees")
            if isinstance(deductees, list):
                if "deductee_count" not in challan_row:
                    challan_row["deductee_count"] = len(deductees)
                for deductee in deductees:
                    deductee_payload = _payload_as_dict(deductee)
                    if not deductee_payload:
                        continue
                    deduction_row = dict(deductee_payload)
                    for key, value in challan_row.items():
                        if key not in deduction_row:
                            deduction_row[key] = value
                    for key, value in batch_header.items():
                        key_text = str(key or "").strip()
                        if key_text and key_text not in deduction_row:
                            deduction_row[key_text] = value
                    deduction_rows.append(deduction_row)
            challan_rows.append(challan_row)

    return deductor_rows, challan_rows, deduction_rows


def _traces_sections_from_files(files: list[ComplianceTracesFile]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    deductor_rows: list[dict[str, Any]] = []
    challan_rows: list[dict[str, Any]] = []
    deduction_rows: list[dict[str, Any]] = []

    for file_row in files:
        raw = _payload_as_dict(file_row.raw_json or {})
        batch_header = _payload_as_dict(raw.get("batch_header"))
        file_header = _payload_as_dict(raw.get("file_header"))

        if "tan" not in batch_header and file_row.tan:
            batch_header["tan"] = file_row.tan
        if "financial_year" not in batch_header and file_row.financial_year:
            batch_header["financial_year"] = file_row.financial_year
        if "assessment_year" not in batch_header and file_row.assessment_year:
            batch_header["assessment_year"] = file_row.assessment_year
        if "quarter" not in batch_header and file_row.quarter:
            batch_header["quarter"] = file_row.quarter
        if "return_type" not in batch_header and file_row.return_type:
            batch_header["return_type"] = file_row.return_type

        per_file_deductor, per_file_challan, per_file_deduction = _traces_sections_from_structured(
            {
                "batch_header": batch_header,
                "file_header": file_header,
                "challans": raw.get("challans") if isinstance(raw.get("challans"), list) else [],
            }
        )
        deductor_rows.extend(per_file_deductor)
        challan_rows.extend(per_file_challan)
        deduction_rows.extend(per_file_deduction)

    return deductor_rows, challan_rows, deduction_rows


def _build_traces_export_workbook(
    deductor_rows: list[dict[str, Any]],
    challan_rows: list[dict[str, Any]],
    deduction_rows: list[dict[str, Any]],
) -> Workbook:
    workbook = Workbook()
    workbook.remove(workbook.active)
    _traces_append_sheet_rows(
        workbook,
        "Deductor",
        deductor_rows,
        [
            "tan",
            "deductor_name",
            "return_type",
            "financial_year",
            "assessment_year",
            "quarter",
            "email",
            "mobile",
            "responsible_person",
            "responsible_person_designation",
        ],
    )
    _traces_append_sheet_rows(
        workbook,
        "Challan",
        challan_rows,
        [
            "financial_year",
            "assessment_year",
            "quarter",
            "batch_no",
            "challan_serial_index",
            "challan_serial_no",
            "challan_no",
            "bsr_code",
            "challan_date",
            "booking_date",
            "deductee_count",
            "tds_amount",
            "surcharge",
            "cess",
            "interest",
            "fee",
            "total_tax_deposit",
            "batch_tan",
            "deductor_name",
            "return_type",
        ],
    )
    _traces_append_sheet_rows(
        workbook,
        "Deduction",
        deduction_rows,
        [
            "financial_year",
            "assessment_year",
            "quarter",
            "batch_no",
            "challan_serial_index",
            "challan_serial_no",
            "deductee_serial_no",
            "deductee_code",
            "pan",
            "deductee_name",
            "section_code",
            "section",
            "payment_amount",
            "deduction_amount",
            "tds_amount",
            "total_tax_deducted",
            "total_tax_deposited",
            "payment_date",
            "deduction_date",
            "deposit_date",
            "transaction_date",
            "rate",
            "challan_no",
            "bsr_code",
            "challan_date",
            "booking_date",
            "batch_tan",
            "deductor_name",
            "return_type",
        ],
    )
    return workbook


def _classify_ledger_entry(payload: dict[str, Any]) -> str:
    text = " ".join(
        [
            str(payload.get("entry_type") or ""),
            str(payload.get("voucher_type") or ""),
            str(payload.get("reference") or ""),
            str(payload.get("narration") or ""),
        ]
    ).lower()
    if "opening" in text:
        return "opening"
    if "deduct" in text or "tds payable" in text:
        return "deduction"
    if "payment" in text or "challan" in text:
        return "payment"
    if "transfer" in text or "journal" in text:
        return "transfer"
    if "adjust" in text or "reversal" in text:
        return "adjustment"
    return "others"


def _parse_flexible_date(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, date):
        return datetime.combine(value, datetime.min.time())
    raw = str(value or "").strip()
    if not raw:
        return None
    cleaned = raw.replace("T", " ").replace("Z", "")
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError:
        pass
    for fmt in (
        "%Y-%m-%d",
        "%d-%m-%Y",
        "%d-%m-%y",
        "%d/%m/%Y",
        "%d/%m/%y",
        "%Y/%m/%d",
        "%y-%m-%d",
        "%y/%m/%d",
        "%d%m%Y",
        "%d%m%y",
        "%Y-%m-%d %H:%M:%S",
        "%Y/%m/%d %H:%M:%S",
        "%d-%b-%y",
        "%d-%b-%Y",
        "%d/%b/%y",
        "%d/%b/%Y",
        "%d %b %y",
        "%d %b %Y",
    ):
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            continue
    return None


def _natural_sort_key(value: Any) -> tuple[tuple[int, int | str], ...]:
    text = str(value or "").strip().casefold()
    if not text:
        return ((2, ""),)
    parts = [part for part in re.split(r"(\d+)", text) if part]
    if not parts:
        return ((2, ""),)
    key: list[tuple[int, int | str]] = []
    for part in parts:
        if part.isdigit():
            key.append((0, int(part)))
        else:
            key.append((1, part))
    return tuple(key)


def _transaction_cumulative_sort_key(row: "TdsRecord") -> tuple[datetime, tuple[tuple[int, int | str], ...], tuple[tuple[int, int | str], ...]]:
    payload = row.payload or {}
    accounting_date_value = _payload_find_value(
        payload,
        [
            "accounting_date",
            "accounting date",
            "Accounting date",
            "acounting date",
            "accounted_date",
            "Accounted Date",
            "voucher_date",
            "date",
        ],
        None,
    )
    fallback_invoice_date_value = _payload_find_value(
        payload,
        [
            "invoice_date",
            "invoice date",
            "bill_date",
            "bill date",
        ],
        None,
    )
    accounting_date = (
        _parse_flexible_date(accounting_date_value)
        or _parse_flexible_date(fallback_invoice_date_value)
        or row.updated_at
        or row.created_at
        or datetime.min
    )
    invoice_no_value = _payload_find_value(
        payload,
        [
            "invoice_no",
            "invoice no",
            "invoice number",
            "voucher_no",
            "voucher no",
            "voucher ref no",
            "vch no",
            "reference",
        ],
        row.record_key,
    )
    transaction_ref = _payload_find_value(payload, ["record_key", "transaction_id"], row.record_key)
    return (
        accounting_date,
        _natural_sort_key(invoice_no_value),
        _natural_sort_key(transaction_ref),
    )


def _fy_from_date(value: Any) -> str:
    d = _parse_flexible_date(value)
    if not d:
        return ""
    start = d.year if d.month >= 4 else d.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def _coerce_financial_year_label(value: Any) -> str:
    fy = _normalize_financial_year_label(value)
    match = re.match(r"^(\d{4})-(\d{2})$", fy)
    if not match:
        return ""
    start_year = int(match.group(1))
    end_two_digits = int(match.group(2))
    if ((start_year + 1) % 100) != end_two_digits:
        return ""
    return fy


def _resolve_payload_financial_year(payload: dict[str, Any]) -> str:
    source = payload if isinstance(payload, dict) else {}
    explicit_candidates = (
        source.get("financial_year"),
        source.get("accounting_fy"),
        source.get("invoice_fy"),
        source.get("fy"),
    )
    for candidate in explicit_candidates:
        fy = _coerce_financial_year_label(candidate)
        if fy:
            return fy
    date_candidates = (
        source.get("accounting_date"),
        source.get("invoice_date"),
        source.get("voucher_date"),
        source.get("date"),
        source.get("ledger_period_start"),
        source.get("ledger_period_end"),
        source.get("opening_date"),
        source.get("closing_date"),
    )
    for candidate in date_candidates:
        fy = _coerce_financial_year_label(_fy_from_date(candidate))
        if fy:
            return fy
    return ""


def _normalize_ymd_date(value: Any) -> str:
    d = _parse_flexible_date(value)
    if d:
        return d.strftime("%Y-%m-%d")
    return str(value or "").strip()


def _parse_ledger_date(raw: Any) -> datetime | None:
    return _parse_flexible_date(raw)


def _log_upload(db: Session, company_id: int, upload_id: str, ingestion_type: str, file_name: str, status: str, summary: dict[str, Any]) -> None:
    row = (
        db.query(TdsUploadLog)
        .filter(TdsUploadLog.company_id == company_id, TdsUploadLog.upload_id == upload_id, TdsUploadLog.ingestion_type == ingestion_type)
        .first()
    )
    if row:
        row.status = status
        row.summary = summary
        row.updated_at = datetime.utcnow()
        return
    db.add(
        TdsUploadLog(
            company_id=company_id,
            upload_id=upload_id,
            ingestion_type=ingestion_type,
            file_name=file_name,
            status=status,
            summary=summary,
        )
    )


def _replace_error_logs(db: Session, company_id: int, upload_id: str, ingestion_type: str, errors: list[dict[str, Any]]) -> None:
    db.query(TdsUploadErrorLog).filter(
        TdsUploadErrorLog.company_id == company_id,
        TdsUploadErrorLog.upload_id == upload_id,
        TdsUploadErrorLog.ingestion_type == ingestion_type,
    ).delete()
    for err in errors:
        db.add(
            TdsUploadErrorLog(
                company_id=company_id,
                upload_id=upload_id,
                ingestion_type=ingestion_type,
                row_number=int(err.get("row_number") or 0),
                error_code=str(err.get("error_code") or "VALIDATION"),
                message=str(err.get("message") or "Validation error"),
                row_data=_json_safe(err.get("row_data") or {}),
            )
        )


def _normalize_financial_year_label(value: Any) -> str:
    raw = str(value or "").strip().upper()
    if not raw:
        return ""
    raw = re.sub(r"^FY\s*", "", raw)
    raw = raw.replace("/", "-").replace(" ", "")
    compact_match = re.match(r"^(\d{4})(\d{2}|\d{4})$", raw)
    if compact_match:
        start = compact_match.group(1)
        end2 = compact_match.group(2)[-2:]
        return f"{start}-{end2}"
    match = re.match(r"^(\d{4})-(\d{2}|\d{4})$", raw)
    if not match:
        return raw
    start = match.group(1)
    end = match.group(2)
    end2 = end[-2:]
    return f"{start}-{end2}"


def _assessment_year_from_financial_year(value: Any) -> str:
    fy = _normalize_financial_year_label(value)
    match = re.match(r"^(\d{4})-(\d{2})$", fy)
    if not match:
        return ""
    start = int(match.group(1)) + 1
    end = (int(match.group(2)) + 1) % 100
    return f"{start}-{str(end).zfill(2)}"


def _pick_payload_value(payload: dict[str, Any], keys: list[str], fallback: Any = "") -> Any:
    value = _payload_find_value(payload, keys, None)
    if value is None:
        return fallback
    if isinstance(value, str) and not value.strip():
        return fallback
    return value


def _coerce_keyword_list(payload: dict[str, Any]) -> list[str]:
    def _split_keywords(raw: Any) -> list[str]:
        return [x.strip() for x in re.split(r"[,\n;|]+", str(raw or "")) if x.strip()]

    source = payload.get("keyword_list")
    if isinstance(source, list):
        items = [str(x).strip() for x in source if str(x).strip()]
    else:
        merged = payload.get("keywords") or payload.get("keyword_set") or payload.get("nature_keywords") or payload.get("keyword") or ""
        items = _split_keywords(merged)
    seen: set[str] = set()
    unique: list[str] = []
    for item in items:
        lowered = item.casefold()
        if lowered in seen:
            continue
        seen.add(lowered)
        unique.append(item)
    return unique


def _resolve_transaction_nature(
    keyword_rows: list[TdsRecord],
    payload: dict[str, Any],
    fy: str,
    applicability_rows: list[TdsRecord] | None = None,
) -> tuple[str, str, str]:
    expense_classification_aliases = [
        "expense_acs_classification",
        "expense a/cs classification",
        "expense acs classification",
        "expense_a_cs_classification",
        "expense account classification",
        "expense_head_classification",
        "expense - head classification",
        "expense head classification",
        "expense_category",
        "books_ledger_name",
        "books ledger name",
        "ledger_name",
        "ledger name",
        "narration",
        "description",
        "nature_of_transaction_uploaded",
        "uploaded_nature_of_transaction",
        "transaction_nature",
    ]

    text_parts: list[str] = []
    seen_text_parts: set[str] = set()
    for alias in expense_classification_aliases:
        val = _payload_find_value(payload, [alias], "")
        text_value = ""
        if isinstance(val, str) and val.strip():
            text_value = val.strip()
        elif val is not None and not isinstance(val, (dict, list, tuple, set)):
            text_value = str(val).strip()
        if not text_value:
            continue
        lowered_value = text_value.casefold()
        if lowered_value in seen_text_parts:
            continue
        seen_text_parts.add(lowered_value)
        text_parts.append(text_value)

    text = " ".join(text_parts).strip().lower()
    if not text:
        return "", "", ""

    fy_key = _normalize_financial_year_label(fy)
    keyword_candidates: list[tuple[int, int, int, str, str, str]] = []
    seen_candidates: set[tuple[int, str, str, str]] = set()
    candidate_sources: list[tuple[int, list[TdsRecord]]] = [(0, keyword_rows)]
    if applicability_rows:
        candidate_sources.append((1, applicability_rows))

    for source_rank, source_rows in candidate_sources:
        for row in source_rows:
            if str(row.status or "").strip().lower() == "deleted":
                continue
            kw_payload = row.payload or {}
            row_fy = str(_pick_payload_value(kw_payload, ["financial_year", "financialYear"], "")).strip()
            fy_rank = 0
            if fy_key and row_fy and _normalize_financial_year_label(row_fy) != fy_key:
                fy_rank = 1

            nature = str(
                _pick_payload_value(
                    kw_payload,
                    ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"],
                    "",
                )
            ).strip()
            if not nature:
                continue

            keywords = _coerce_keyword_list(kw_payload)
            # Allow direct nature matching when keyword list is not maintained for a mapped nature.
            if not keywords:
                if source_rank == 0:
                    keywords = [nature]
                else:
                    continue

            for keyword in keywords:
                keyword_norm = keyword.strip().lower()
                if not keyword_norm:
                    continue
                record_key = str(row.record_key or "").strip()
                dedupe_key = (source_rank, keyword_norm, nature.casefold(), record_key)
                if dedupe_key in seen_candidates:
                    continue
                seen_candidates.add(dedupe_key)
                keyword_candidates.append((source_rank, fy_rank, -len(keyword_norm), keyword_norm, nature, record_key))

    keyword_candidates.sort(key=lambda item: (item[0], item[1], item[2]))
    padded = f" {text} "
    for _, _, _, keyword, nature, record_key in keyword_candidates:
        if f" {keyword} " in padded or keyword in text:
            return nature, keyword, record_key
    return "", "", ""


def _fallback_tds_rule_for_nature(nature: str, deductee_type: str) -> dict[str, Any]:
    nature_key = _normalize_key(nature)
    nature_compact = re.sub(r"[^a-z0-9]+", "_", nature_key).strip("_")
    nature_tokens = {token for token in nature_compact.split("_") if token}
    person_key = _normalize_person_bucket(deductee_type)
    if not nature_key:
        return {}

    if "work_contract" in nature_compact or ({"work", "contract"} <= nature_tokens):
        rate = 1.0 if person_key == "individual" else 2.0
        return {
            "section_code": "194C",
            "tds_rate": rate,
            "default_rate": rate,
            "higher_rate": 20.0,
            "missing_pan_rate": 20.0,
            "transaction_threshold": 30000.0,
            "pan_threshold": 100000.0,
            "computation_type": "from_zero",
        }
    if "commission" in nature_compact or "brokerage" in nature_compact:
        return {
            "section_code": "194H",
            "tds_rate": 2.0,
            "default_rate": 2.0,
            "higher_rate": 20.0,
            "missing_pan_rate": 20.0,
            "transaction_threshold": 20000.0,
            "pan_threshold": 20000.0,
            "computation_type": "from_zero",
        }
    if (
        "profession_fee" in nature_compact
        or "professional_fee" in nature_compact
        or ("technical_service" in nature_compact)
        or (("profession" in nature_tokens or "professional" in nature_tokens or "consultancy" in nature_tokens or "consulting" in nature_tokens) and ("fee" in nature_tokens or "fees" in nature_tokens or "service" in nature_tokens or "services" in nature_tokens))
    ):
        return {
            "section_code": "194J",
            "tds_rate": 10.0,
            "default_rate": 10.0,
            "higher_rate": 20.0,
            "missing_pan_rate": 20.0,
            "transaction_threshold": 50000.0,
            "pan_threshold": 50000.0,
            "computation_type": "from_zero",
        }
    return {}


def _build_tds_rules_from_keyword_master(keyword_rows: list[TdsRecord]) -> list[Any]:
    rules: list[Any] = []
    for row in keyword_rows:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        source_payload = dict(row.payload or {})
        nature = str(
            source_payload.get("nature_of_transaction")
            or source_payload.get("nature")
            or source_payload.get("natureOfTransaction")
            or source_payload.get("transaction_nature")
            or ""
        ).strip()
        if not nature:
            continue

        fallback_rule = _fallback_tds_rule_for_nature(nature, str(source_payload.get("deductee_type") or ""))
        has_explicit_rule = any(
            _has_value(source_payload.get(key))
            for key in [
                "tds_rate",
                "default_rate",
                "rate",
                "tdsRate",
                "higher_rate",
                "missing_pan_rate",
                "transaction_threshold",
                "threshold_single_transaction",
                "single_transaction_threshold",
                "pan_threshold",
                "threshold_aggregate_transaction",
                "aggregate_transaction_threshold",
                "aggregate_threshold",
            ]
        )
        if not fallback_rule and not has_explicit_rule:
            continue

        merged_payload = {**fallback_rule, **source_payload}
        merged_payload["nature_of_transaction"] = nature
        merged_payload.setdefault("transaction_nature", nature)
        merged_payload.setdefault("natureOfTransaction", nature)
        merged_payload.setdefault("pan_required", True)
        merged_payload.setdefault("deductee_type", str(source_payload.get("deductee_type") or "Any"))
        merged_payload.setdefault(
            "deductee_residential_status",
            str(source_payload.get("deductee_residential_status") or "Any"),
        )
        merged_payload["_tds_rule_source"] = "fallback" if fallback_rule and not has_explicit_rule else "keyword"

        rules.append(
            SimpleNamespace(
                record_key=str(row.record_key or "").strip() or f"KW-RULE-{_normalize_key(nature)}",
                status=str(row.status or "active"),
                payload=merged_payload,
            )
        )
    return rules


def _normalize_person_bucket(value: Any) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    if "company" in text:
        return "company"
    if "individual" in text:
        return "individual"
    if "huf" in text:
        return "huf"
    if "firm" in text:
        return "firm"
    if "trust" in text:
        return "trust"
    if "government" in text:
        return "government"
    return text


def _normalize_residential_bucket(value: Any) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    if "non" in text and "resident" in text:
        return "non-resident"
    if "resident" in text:
        return "resident"
    return text


def _resolve_applicability_rule(
    applicability_rows: list[Any],
    section: str,
    nature: str,
    deductee_type: str,
    deductee_residential: str,
) -> tuple[Any | None, str]:
    section_norm = str(section or "").strip().upper()
    nature_norm = str(nature or "").strip().casefold()
    person_norm = _normalize_person_bucket(deductee_type)
    residential_norm = _normalize_residential_bucket(deductee_residential)
    if not section_norm and not nature_norm:
        return None, ""

    candidates: list[tuple[int, Any, str]] = []
    for row in applicability_rows:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        payload = row.payload or {}
        row_section_payload = str(
            _pick_payload_value(payload, ["section_code", "section_number", "sectionNumber"], "")
        ).strip().upper()
        row_section = row_section_payload or str(row.record_key or "").strip().upper()
        row_nature = str(
            _pick_payload_value(payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature"], "")
        ).strip()
        row_type = _normalize_person_bucket(_pick_payload_value(payload, ["deductee_type", "deducteeType"], ""))
        row_residential = _normalize_residential_bucket(
            _pick_payload_value(payload, ["deductee_residential_status", "deducteeResidentialStatus"], "")
        )

        if section_norm and row_section_payload:
            if row_section != section_norm and not str(row.record_key or "").strip().upper().startswith(section_norm):
                continue

        score = 0
        if nature_norm and row_nature:
            row_nature_norm = row_nature.casefold()
            if row_nature_norm == nature_norm:
                score += 8
            elif nature_norm in row_nature_norm or row_nature_norm in nature_norm:
                score += 4
        elif not row_nature:
            score += 1

        if person_norm:
            if not row_type or row_type in {"any", "all", "unmapped person"}:
                score += 1
            elif row_type == person_norm:
                score += 4
            else:
                score -= 2
        elif not row_type:
            score += 1

        if residential_norm:
            if not row_residential or row_residential in {"any", "all"}:
                score += 1
            elif row_residential == residential_norm:
                score += 3
            else:
                score -= 1
        elif not row_residential:
            score += 1

        candidates.append((score, row, row_section_payload))

    if not candidates and nature_norm:
        for row in applicability_rows:
            if str(row.status or "").strip().lower() == "deleted":
                continue
            payload = row.payload or {}
            row_nature = str(
                _pick_payload_value(payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature"], "")
            ).strip()
            if row_nature and row_nature.casefold() == nature_norm:
                row_section = str(
                    _pick_payload_value(payload, ["section_code", "section_number", "sectionNumber"], "")
                ).strip().upper()
                candidates.append((5, row, row_section))

    if not candidates:
        return None, section_norm

    candidates.sort(key=lambda item: item[0], reverse=True)
    best = candidates[0]
    return best[1], best[2]


def _is_any_bucket_value(value: Any) -> bool:
    return _normalize_key(value) in {"", "any", "all", "n/a", "na", "unmapped person"}


def _bucket_value_matches(expected: Any, actual: Any, normalizer: Any) -> bool:
    if _is_any_bucket_value(expected):
        return True
    return normalizer(expected) == normalizer(actual)


def _as_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in {"true", "1", "yes", "y"}:
        return True
    if text in {"false", "0", "no", "n"}:
        return False
    return default


def _resolve_condition_value(source: dict[str, Any], field: str) -> Any:
    if field in source:
        return source.get(field)
    current: Any = source
    for part in [x for x in str(field or "").split(".") if x]:
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


def _evaluate_additional_conditions(
    rule_payload: dict[str, Any],
    context: dict[str, Any],
) -> tuple[bool, list[dict[str, Any]]]:
    raw_conditions = (
        rule_payload.get("additional_conditions")
        or rule_payload.get("rule_conditions")
        or rule_payload.get("applicability_conditions")
        or []
    )
    if not isinstance(raw_conditions, list):
        return True, []
    failures: list[dict[str, Any]] = []
    for condition in raw_conditions:
        if not isinstance(condition, dict):
            continue
        field = str(condition.get("field") or condition.get("key") or "").strip()
        if not field:
            continue
        operator = str(condition.get("operator") or condition.get("op") or "eq").strip().lower()
        expected = condition.get("value", condition.get("expected"))
        actual = _resolve_condition_value(context, field)

        passed = True
        if operator in {"eq", "="}:
            passed = _normalize_key(actual) == _normalize_key(expected)
        elif operator in {"neq", "!=", "not_eq"}:
            passed = _normalize_key(actual) != _normalize_key(expected)
        elif operator == "contains":
            passed = _normalize_key(expected) in _normalize_key(actual)
        elif operator == "in":
            if isinstance(expected, list):
                allowed = {_normalize_key(x) for x in expected}
            else:
                allowed = {_normalize_key(x) for x in str(expected or "").split(",") if str(x).strip()}
            passed = _normalize_key(actual) in allowed
        elif operator == "not_in":
            if isinstance(expected, list):
                blocked = {_normalize_key(x) for x in expected}
            else:
                blocked = {_normalize_key(x) for x in str(expected or "").split(",") if str(x).strip()}
            passed = _normalize_key(actual) not in blocked
        elif operator == "gt":
            passed = _safe_float(actual, float("-inf")) > _safe_float(expected, float("inf"))
        elif operator == "gte":
            passed = _safe_float(actual, float("-inf")) >= _safe_float(expected, float("inf"))
        elif operator == "lt":
            passed = _safe_float(actual, float("inf")) < _safe_float(expected, float("-inf"))
        elif operator == "lte":
            passed = _safe_float(actual, float("inf")) <= _safe_float(expected, float("-inf"))
        elif operator == "exists":
            passed = actual not in {None, "", []}
        elif operator == "not_exists":
            passed = actual in {None, "", []}

        if not passed:
            failures.append(
                {
                    "field": field,
                    "operator": operator,
                    "expected": expected,
                    "actual": actual,
                    "message": str(condition.get("message") or f"Condition failed: {field} {operator} {expected}"),
                }
            )
    return not failures, failures


def _compute_transactions(
    db: Session,
    company_id: int,
    tolerance: float,
    round_off: float,
    transaction_keys: set[str] | None = None,
    source_mode: ComputeSourceMode = "transaction",
) -> dict[str, Any]:
    transactions = [
        x
        for x in _list_compute_source_records(db, company_id, source_mode)
        if str(x.status or "").strip().lower() != "deleted"
    ]
    if transaction_keys:
        transactions = [x for x in transactions if x.record_key in transaction_keys]
    keyword_rows = _list_records(db, company_id, "keyword_master")
    tds_rule_rows = _build_tds_rules_from_keyword_master(keyword_rows)
    vendors = {x.record_key: x for x in _list_records(db, company_id, "vendor_master")}
    vendor_by_key_normalized = {
        _normalize_key(v.record_key): v
        for v in vendors.values()
        if str(v.record_key or "").strip()
    }
    vendor_by_pan: dict[str, TdsRecord] = {}
    for vendor in vendors.values():
        vpan = _normalize_pan((vendor.payload or {}).get("pan"))
        if vpan and _is_valid_pan(vpan):
            vendor_by_pan[vpan] = vendor
    deductees = _list_records(db, company_id, "deductee_master")
    special_cases = {x.record_key: x for x in _list_records(db, company_id, "special_case")}
    lower_master = _list_records(db, company_id, "lower_deduction_master")
    exclusions = _list_records(db, company_id, "exclusion_master")
    no_deductions = _list_records(db, company_id, "no_deduction_master")
    coa_identity_by_ledger_name = _build_coa_ledger_identity_lookup(db, company_id) if source_mode == "ledger" else {}

    deductee_by_vendor: dict[str, dict[str, Any]] = {}
    deductee_by_key: dict[str, dict[str, Any]] = {}
    deductee_by_pan: dict[str, dict[str, Any]] = {}
    deductee_by_name: dict[str, dict[str, Any]] = {}
    for row in deductees:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        payload = row.payload or {}
        vendor_key = _normalize_key(payload.get("vendor_key"))
        if vendor_key:
            deductee_by_vendor[vendor_key] = payload
        deductee_key = _normalize_key(payload.get("deductee_id") or row.record_key)
        if deductee_key:
            deductee_by_key[deductee_key] = payload
        dpan = _normalize_pan(payload.get("pan") or payload.get("pan_as_per_traces"))
        if dpan and _is_valid_pan(dpan):
            deductee_by_pan[dpan] = payload
        deductee_name = _normalize_key(payload.get("deductee_name") or payload.get("name"))
        if deductee_name and deductee_name not in deductee_by_name:
            deductee_by_name[deductee_name] = payload

    excluded_vendors = {str((x.payload or {}).get("vendor_key") or "").strip() for x in exclusions if str(x.status or "").strip().lower() != "deleted"}
    no_deduction_vendors = {str((x.payload or {}).get("vendor_key") or "").strip() for x in no_deductions if str(x.status or "").strip().lower() != "deleted"}

    lower_by_vendor_fy: dict[tuple[str, str], TdsRecord] = {}
    for cert in lower_master:
        if str(cert.status or "").strip().lower() == "deleted":
            continue
        payload = cert.payload or {}
        vendor_key = str(payload.get("vendor_key") or "").strip()
        fy = _normalize_financial_year_label(payload.get("financial_year"))
        if vendor_key and fy:
            lower_by_vendor_fy[(vendor_key, fy)] = cert

    rows: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []
    summary = {
        "total_transactions": 0,
        "applicable_transactions": 0,
        "non_applicable_transactions": 0,
        "total_tds_computed": 0.0,
        "pending_review": 0,
        "exceptions": 0,
        "skipped_records": 0,
        "taxable_amount": 0.0,
        "computed_tds": 0.0,
        "books_total": 0.0,
        "variance_total": 0.0,
        "approved_transactions": 0,
        "recomputed_transactions": 0,
    }

    category_to_section: dict[str, str] = {}
    for rule in tds_rule_rows:
        for category in (rule.payload or {}).get("expense_categories", []):
            category_key = _canonical_field_key(category) or _normalize_key(category)
            category_to_section[category_key] = str(
                _pick_payload_value(rule.payload or {}, ["section_code", "section_number", "sectionNumber"], rule.record_key)
                or ""
            ).strip().upper()

    transactions = sorted(transactions, key=_transaction_cumulative_sort_key)

    aggregate_threshold_states: dict[str, AggregateThresholdState] = defaultdict(AggregateThresholdState)
    for tx in transactions:
        summary["total_transactions"] += 1
        payload = tx.payload or {}
        tx_errors: list[str] = []
        tx_warnings: list[str] = []
        special_flags: list[str] = []

        section = str(
            _payload_find_value(
                payload,
                ["manual_section", "section", "mapped_section", "section_code", "tds_section", "applicable_section"],
                "",
            )
            or ""
        ).strip().upper()
        expense_category = str(
            _payload_find_value(
                payload,
                ["expense_category", "expense_head_classification", "expense_acs_classification", "ledger_name"],
                "misc",
            )
            or "misc"
        ).strip().lower()
        # Prevent stale computed fields from becoming the next run's base
        # transaction amount. Aggregate-threshold tracking must use original
        # transaction taxable value / amount.
        base_amount_payload = dict(payload)
        base_amount_payload.pop("computed_amount", None)
        base_amount_payload.pop("taxable_amount", None)
        amount = resolve_taxable_base_amount(base_amount_payload, _safe_float(payload.get("amount"), 0.0))
        books_tds = _safe_float(
            _payload_find_value(
                payload,
                ["books_tds", "tds_deduction", "TDS Deduction", "tds_payable_amount", "tds payable amount", "tds_receivable_amount", "tds_amount"],
                0,
            ),
            0,
        )
        if source_mode == "ledger":
            party_name_for_coa = str(
                _payload_find_value(
                    payload,
                    [
                        "party_ledger_name",
                        "Party Ledger Name",
                        "party_name",
                        "party name",
                        "Party name",
                        "against_ledger",
                        "Against Ledger",
                        "against ledger",
                        "particulars",
                        "Particulars",
                        "partname/A/c name",
                        "A/c name",
                    ],
                    "",
                )
                or ""
            ).strip()
            coa_identity = coa_identity_by_ledger_name.get(_normalize_key(party_name_for_coa), {})
            matched_coa_ledger_name = str(coa_identity.get("ledger_name") or "").strip()
            if matched_coa_ledger_name:
                payload["coa_matched_ledger_name"] = matched_coa_ledger_name
            coa_pan = _normalize_pan(coa_identity.get("pan"))
            coa_gstin = str(coa_identity.get("gstin") or "").strip().upper()
            coa_tan = str(coa_identity.get("tan") or "").strip().upper()
            payload["party_pan"] = coa_pan
            payload["vendor_pan"] = coa_pan
            payload["pan"] = coa_pan
            payload["party_gstin"] = coa_gstin
            payload["vendor_gstin"] = coa_gstin
            payload["gstin"] = coa_gstin
            payload["party_tan"] = coa_tan
            payload["vendor_tan"] = coa_tan
            payload["tan"] = coa_tan

        fy = str(
            _payload_find_value(
                payload,
                ["financial_year", "accounting_fy", "invoice_fy", "fy"],
                "",
            )
            or ""
        ).strip()
        if not fy:
            fy = _fy_from_date(payload.get("accounting_date")) or _fy_from_date(payload.get("invoice_date")) or ""
        normalized_fy = _normalize_financial_year_label(fy)

        uploaded_nature = str(
            _payload_find_value(
                payload,
                [
                    "nature_of_transaction_uploaded",
                    "uploaded_nature_of_transaction",
                    "nature_of_transaction_raw",
                    "nature_of_transaction",
                    "transaction_nature",
                ],
                "",
            )
            or ""
        ).strip()
        nature_from_keyword, matched_keyword, keyword_rule_key = _resolve_transaction_nature(
            keyword_rows,
            payload,
            fy,
        )
        resolved_nature = uploaded_nature or nature_from_keyword

        if not section:
            section_lookup_key = _canonical_field_key(expense_category) or _normalize_key(expense_category)
            section = category_to_section.get(section_lookup_key, "")

        vendor_key = str(_payload_find_value(payload, ["vendor_key", "vendor_code", "vendor", "supplier_code"], "") or "").strip()
        candidate_pan = _normalize_pan(_payload_find_value(payload, ["vendor_pan", "party_pan", "pan", "deductee_pan"], ""))
        candidate_deductee_key = str(_payload_find_value(payload, ["deductee_id", "deductee_key", "deductee_code"], "") or "").strip()
        candidate_deductee_name = str(
            _payload_find_value(payload, ["deductee_name", "party_name", "vendor_name", "vendor name"], "")
            or ""
        ).strip()
        if amount <= 0:
            tx_errors.append("Transaction amount must be greater than zero")

        vendor = vendors.get(vendor_key) if vendor_key else None
        if not vendor and vendor_key:
            vendor = vendor_by_key_normalized.get(_normalize_key(vendor_key))
            if vendor:
                vendor_key = vendor.record_key
        if not vendor and candidate_pan and candidate_pan in vendor_by_pan:
            vendor = vendor_by_pan[candidate_pan]
            vendor_key = vendor.record_key
        vendor_payload = vendor.payload if vendor else {}
        pan = _normalize_pan(
            payload.get("party_pan")
            or payload.get("vendor_pan")
            or payload.get("deductee_pan")
            or vendor_payload.get("pan")
            or payload.get("pan")
            or candidate_pan
        )

        deductee_payload = deductee_by_vendor.get(_normalize_key(vendor_key), {}) if vendor_key else {}
        if not deductee_payload and candidate_deductee_key:
            deductee_payload = deductee_by_key.get(_normalize_key(candidate_deductee_key), {})
        if not deductee_payload and pan and _is_valid_pan(pan):
            deductee_payload = deductee_by_pan.get(pan, {})
        if not deductee_payload and candidate_deductee_name:
            deductee_payload = deductee_by_name.get(_normalize_key(candidate_deductee_name), {})

        if not vendor_key and deductee_payload:
            vendor_key = str(deductee_payload.get("vendor_key") or "").strip()
        if vendor_key and not vendor:
            vendor = vendors.get(vendor_key) or vendor_by_key_normalized.get(_normalize_key(vendor_key))
            if vendor:
                vendor_key = vendor.record_key
                vendor_payload = vendor.payload or {}

        if not pan:
            pan = _normalize_pan(deductee_payload.get("pan") or deductee_payload.get("pan_as_per_traces"))
        has_pan = bool(pan and _is_valid_pan(pan))
        if has_pan and not vendor_key and pan in vendor_by_pan:
            linked_vendor = vendor_by_pan[pan]
            vendor = linked_vendor
            vendor_payload = linked_vendor.payload or {}
            vendor_key = linked_vendor.record_key

        has_identity_hints = bool(vendor_key or candidate_deductee_key or candidate_deductee_name or has_pan)
        deductee_master_missing = bool(not deductee_payload and has_identity_hints)
        if not vendor_key and not deductee_payload:
            if has_identity_hints:
                tx_warnings.append("Deductee mapping is missing")
            else:
                tx_errors.append("Deductee mapping is missing")
        if vendor_key and not vendor and not deductee_payload:
            tx_warnings.append("Deductee master record not found")
        deductee_name = str(
            payload.get("deductee_name")
            or payload.get("party_name")
            or deductee_payload.get("deductee_name")
            or deductee_payload.get("name")
            or vendor_payload.get("vendor_name")
            or vendor_payload.get("name")
            or ""
        ).strip()

        # Person type must come from Deductee master only. Transaction classification
        # fields (for example party head = Liability) are not person type.
        detected_person = str(
            deductee_payload.get("person_status")
            or deductee_payload.get("person_type")
            or ""
        ).strip()
        if deductee_payload and not detected_person:
            tx_errors.append("Person type is missing in Deductee master")
        elif not deductee_payload:
            tx_warnings.append("Person type is unavailable because deductee master is not mapped")
        detected_residential = str(
            _payload_find_value(
                payload,
                ["residential_status", "residence_status", "deductee_residential_status"],
                deductee_payload.get("residential_status") or vendor_payload.get("residential_status") or "",
            )
            or ""
        ).strip()

        selected_rule, resolved_section = _resolve_applicability_rule(
            applicability_rows=tds_rule_rows,
            section="",
            nature=resolved_nature,
            deductee_type=detected_person,
            deductee_residential=detected_residential,
        )
        section = resolved_section or section
        rule = selected_rule
        rule_payload = dict(rule.payload or {}) if rule else {}
        if rule and _normalize_key(rule_payload.get("_tds_rule_source")) == "fallback":
            dynamic_rule = _fallback_tds_rule_for_nature(
                str(rule_payload.get("nature_of_transaction") or resolved_nature or ""),
                detected_person,
            )
            rule_payload = {**rule_payload, **dynamic_rule}

        if not matched_keyword and not nature_from_keyword:
            tx_errors.append("Keyword Not Matched")
        if not rule:
            tx_errors.append("TDS Rule Not Found")

        rule_person = _pick_payload_value(rule_payload, ["deductee_type", "deducteeType", "person_type", "personType"], "")
        person_type_match = _bucket_value_matches(rule_person, detected_person, _normalize_person_bucket) if rule else False
        if rule and not person_type_match:
            tx_errors.append("Person type does not satisfy TDS rule")

        rule_residential = _pick_payload_value(
            rule_payload,
            ["deductee_residential_status", "deducteeResidentialStatus", "residential_status", "residentialStatus"],
            "",
        )
        residential_status_match = _bucket_value_matches(rule_residential, detected_residential, _normalize_residential_bucket) if rule else False
        if rule and not residential_status_match:
            tx_errors.append("Residential status does not satisfy TDS rule")

        tx_date_raw = (
            payload.get("accounting_date")
            or payload.get("invoice_date")
            or payload.get("payment_date")
            or payload.get("tds_deducted_date")
            or payload.get("deduction_date")
        )
        tx_date = _parse_flexible_date(tx_date_raw)
        effective_from = _parse_flexible_date(rule_payload.get("effective_from") or rule_payload.get("valid_from")) if rule else None
        effective_to = _parse_flexible_date(rule_payload.get("effective_to") or rule_payload.get("valid_to")) if rule else None
        date_validity = True
        if rule and (effective_from or effective_to):
            if not tx_date:
                date_validity = False
                tx_errors.append("Transaction date is required for rule effective date validation")
            else:
                if effective_from and tx_date < effective_from:
                    date_validity = False
                    tx_errors.append("Transaction date is earlier than rule effective date")
                if effective_to and tx_date > effective_to:
                    date_validity = False
                    tx_errors.append("Transaction date is later than rule expiry date")

        condition_context = {
            **payload,
            **vendor_payload,
            **deductee_payload,
            "section": section,
            "nature_of_transaction": resolved_nature,
            "person_type": detected_person,
            "residential_status": detected_residential,
            "amount": amount,
            "books_tds": books_tds,
            "financial_year": normalized_fy or fy,
        }
        additional_conditions_ok, additional_condition_failures = _evaluate_additional_conditions(rule_payload, condition_context)
        if rule and not additional_conditions_ok:
            tx_errors.append("Configured TDS rule conditions are not satisfied")

        pan_status = str(
            vendor_payload.get("pan_status")
            or vendor_payload.get("pan_validity_status")
            or deductee_payload.get("pan_status")
            or deductee_payload.get("pan_validity_status")
            or ("validated" if has_pan else "missing")
        ).strip().lower()
        pan_required = _as_bool(
            _pick_payload_value(rule_payload, ["pan_required", "pan_mandatory", "is_pan_required"], True),
            True,
        )
        pan_condition_ok = has_pan or not pan_required
        if not has_pan:
            tx_warnings.append("PAN is unavailable or invalid")

        is_import = bool(vendor_payload.get("is_import_vendor", False))
        manual_rate = _safe_float(vendor_payload.get("manual_tds_rate"), _safe_float(vendor_payload.get("manual_rate")))
        vendor_exempt = bool(vendor_payload.get("exempt_vendor", False)) or vendor_key in excluded_vendors
        vendor_no_deduction = bool(vendor_payload.get("no_deduction_case", False)) or vendor_key in no_deduction_vendors

        base_rate = _safe_float(
            _pick_payload_value(rule_payload, ["tds_rate", "default_rate", "rate", "tdsRate"], 0),
            0,
        )
        higher_rate = _safe_float(rule_payload.get("higher_rate"), max(base_rate, 20.0))
        missing_pan_rate = _safe_float(rule_payload.get("missing_pan_rate"), higher_rate)
        threshold = _safe_float(
            _pick_payload_value(
                rule_payload,
                ["transaction_threshold", "threshold_single_transaction", "single_transaction_threshold", "transaction_threshold_amount", "threshold"],
                0,
            ),
            0,
        )
        pan_threshold = _safe_float(
            _pick_payload_value(
                rule_payload,
                ["pan_threshold", "threshold_aggregate_transaction", "aggregate_transaction_threshold", "aggregate_threshold", "pan_threshold_amount"],
                0,
            ),
            0,
        )
        surcharge_rate = _safe_float(
            _pick_payload_value(rule_payload, ["surcharge_rate", "surcharge", "tds_surcharge_rate"], 0),
            0,
        )
        cess_rate = _safe_float(
            _pick_payload_value(rule_payload, ["cess_rate", "cess", "education_cess_rate", "health_education_cess_rate"], 0),
            0,
        )
        computation_type = str(rule_payload.get("computation_type") or "from_zero").strip().lower()

        cert = lower_by_vendor_fy.get((vendor_key, normalized_fy)) if vendor_key and normalized_fy else None

        applied_rate = base_rate
        rate_reason = "base_rule"
        nil_certificate_active = False
        lower_certificate_active = False
        if _as_bool(payload.get("manual_override")) and _safe_float(payload.get("manual_override_rate"), -1) >= 0:
            applied_rate = _safe_float(payload.get("manual_override_rate"))
            rate_reason = "manual_override_rate"
            special_flags.append("manual_override")

        section_special = special_cases.get(f"section:{section}")
        vendor_special = special_cases.get(f"vendor:{vendor_key}")
        if section_special and _safe_float((section_special.payload or {}).get("override_rate"), -1) >= 0:
            applied_rate = _safe_float((section_special.payload or {}).get("override_rate"))
            rate_reason = "section_special_rate"
        if vendor_special and _safe_float((vendor_special.payload or {}).get("override_rate"), -1) >= 0:
            applied_rate = _safe_float((vendor_special.payload or {}).get("override_rate"))
            rate_reason = "vendor_special_rate"
        if is_import and manual_rate > 0:
            applied_rate = manual_rate
            rate_reason = "import_manual_rate"
            special_flags.append("import_vendor")
        elif cert:
            cert_payload = cert.payload or {}
            cert_limit = _safe_float(cert_payload.get("limit_amount"))
            cert_utilized = _safe_float(cert_payload.get("utilized_amount"))
            cert_remaining = round(cert_limit - cert_utilized, 2)
            cert_rate = _safe_float(cert_payload.get("override_rate"))
            cert_type = str(cert_payload.get("certificate_type") or "lower").strip().lower()
            cert_validation_status = str(cert_payload.get("validation_status") or "valid").strip().lower()
            if cert_remaining > 0 and cert_validation_status in {"valid", "validated", "active", "processing", "pending"}:
                if cert_type == "nil":
                    nil_certificate_active = True
                    special_flags.append("nil_deduction")
                    applied_rate = 0.0
                else:
                    lower_certificate_active = True
                    special_flags.append("lower_deduction")
                    applied_rate = cert_rate
                rate_reason = "lower_deduction_certificate"
                cert_payload["utilized_amount"] = round(cert_utilized + amount, 2)
                cert.payload = cert_payload
            else:
                rate_reason = "certificate_limit_exhausted_normal_rate"
        elif vendor_no_deduction:
            applied_rate = 0.0
            rate_reason = "no_deduction"
            special_flags.append("no_deduction")
        elif vendor_exempt:
            applied_rate = 0.0
            rate_reason = "exclusion"
            special_flags.append("exclusion")
        elif not has_pan:
            applied_rate = missing_pan_rate
            rate_reason = "missing_pan_higher_rate"
            special_flags.append("missing_pan")

        section_applicable = bool(rule)
        applicability_blocked = vendor_exempt or vendor_no_deduction or nil_certificate_active
        aggregate_tracking_excluded = is_aggregate_tracking_excluded_transaction(payload, str(tx.status or ""))
        if aggregate_tracking_excluded:
            tx_warnings.append("Transaction is marked as cancelled/reversed/void and excluded from threshold tracking")
        aggregate_candidate = bool(
            amount > 0
            and section_applicable
            and applied_rate > 0
            and not applicability_blocked
            and additional_conditions_ok
            and date_validity
            and person_type_match
            and residential_status_match
            and not tx_errors
            and not aggregate_tracking_excluded
        )

        pan_key = pan or f"VENDOR:{vendor_key or tx.record_key}"
        nature_bucket_raw = resolved_nature or section or "unmapped"
        nature_bucket = _canonical_field_key(nature_bucket_raw) or _normalize_key(nature_bucket_raw) or "unmapped"
        expense_bucket_raw = str(
            _payload_find_value(
                payload,
                [
                    "expense_acs_classification",
                    "expense a/cs classification",
                    "expense_head_classification",
                    "expense - head classification",
                    "expense_category",
                    "books_ledger_name",
                    "ledger_name",
                    "expense_name",
                ],
                expense_category,
            )
            or expense_category
            or "unmapped"
        ).strip()
        expense_bucket = _canonical_field_key(expense_bucket_raw) or _normalize_key(expense_bucket_raw) or "unmapped"
        aggregate_bucket = f"nature:{nature_bucket}|expense:{expense_bucket}"
        aggregate_key = build_aggregate_threshold_key(
            pan_key=pan_key,
            nature_or_section_bucket=aggregate_bucket,
            financial_year=normalized_fy or fy,
        )
        aggregate_state = aggregate_threshold_states[aggregate_key]
        single_threshold_limit = max(0.0, threshold)
        aggregate_threshold_limit = max(0.0, pan_threshold)
        threshold_decision = evaluate_threshold_decision(
            aggregate_state,
            amount=amount,
            single_threshold_limit=single_threshold_limit,
            aggregate_threshold_limit=aggregate_threshold_limit,
            computation_type=computation_type,
            aggregate_candidate=aggregate_candidate,
        )

        transaction_threshold_passed = threshold_decision.transaction_threshold_passed
        pan_threshold_passed = threshold_decision.pan_threshold_passed
        single_threshold_status = threshold_decision.single_threshold_status
        aggregate_threshold_status = threshold_decision.aggregate_threshold_status
        threshold_status = threshold_decision.threshold_status
        threshold_passed = threshold_decision.threshold_passed
        threshold_considered = threshold_decision.threshold_considered
        taxable = threshold_decision.taxable_amount
        running_total_before = threshold_decision.running_total_before
        running_total_after = threshold_decision.running_total_after
        aggregate_total_for_group = threshold_decision.cumulative_group_total
        aggregate_transaction_value = round(aggregate_total_for_group, 2)
        aggregate_threshold_crossed_before = threshold_decision.aggregate_threshold_crossed_before
        aggregate_threshold_crossed_after = threshold_decision.aggregate_threshold_crossed_after
        aggregate_breach_applied_on_cumulative = threshold_decision.aggregate_breach_applied_on_cumulative

        if not threshold_passed:
            taxable = 0.0
            tx_warnings.append("Threshold not exceeded")
        elif aggregate_breach_applied_on_cumulative:
            special_flags.append("aggregate_threshold_first_breach_cumulative_base")

        exemption_not_triggered = not vendor_exempt
        lower_nil_condition_ok = not nil_certificate_active

        tds_applicable = bool(
            section_applicable
            and threshold_passed
            and taxable > 0
            and applied_rate > 0
            and not applicability_blocked
            and not aggregate_tracking_excluded
            and additional_conditions_ok
            and date_validity
            and person_type_match
            and residential_status_match
        )

        final_status = "computed"
        if tx_errors:
            final_status = "error"
        elif not tds_applicable:
            final_status = "skipped"
        computation_status = final_status
        exception_reason = ""
        if any(str(err).strip().lower() == "keyword not matched" for err in tx_errors):
            exception_reason = "Keyword Not Matched"
        elif any(str(err).strip().lower() in {"tds rule not found", "applicability rule not found"} for err in tx_errors):
            exception_reason = "TDS Rule Not Found"
        elif final_status == "error" and tx_errors:
            exception_reason = str(tx_errors[0])
        elif final_status == "skipped" and not threshold_passed:
            exception_reason = "Threshold not exceeded"

        review_status = str(payload.get("review_status") or "").strip().lower()
        if review_status not in {"approved", "rejected", "deleted"}:
            review_status = "pending_review" if final_status != "error" else "exception"

        if final_status == "error":
            taxable = 0.0
            applied_rate = 0.0
            surcharge_rate = 0.0
            cess_rate = 0.0
            tds_applicable = False
            summary["exceptions"] += 1
            summary["skipped_records"] += 1
            summary["non_applicable_transactions"] += 1
        elif final_status == "skipped":
            summary["skipped_records"] += 1
            summary["non_applicable_transactions"] += 1
        else:
            summary["applicable_transactions"] += 1

        base_tds_amount = round((taxable * applied_rate / 100.0), 2) if final_status == "computed" else 0.0
        surcharge_amount = round((base_tds_amount * surcharge_rate / 100.0), 2) if final_status == "computed" else 0.0
        cess_amount = round(((base_tds_amount + surcharge_amount) * cess_rate / 100.0), 2) if final_status == "computed" else 0.0
        calculated = round(base_tds_amount + surcharge_amount + cess_amount + (round_off if final_status == "computed" else 0.0), 2)
        if final_status != "computed":
            calculated = 0.0

        traces_tds = _safe_float(payload.get("traces_tds"))
        variance_books_vs_calc = round(books_tds - calculated, 2)
        variance_books_vs_traces = round(books_tds - traces_tds, 2)
        variance_traces_vs_calc = round(traces_tds - calculated, 2)
        variance_flag = (
            abs(variance_books_vs_calc) > tolerance
            or abs(variance_books_vs_traces) > tolerance
            or abs(variance_traces_vs_calc) > tolerance
        )

        remarks_parts: list[str] = []
        if tx_errors:
            remarks_parts.extend(tx_errors)
        if tx_warnings:
            remarks_parts.extend(tx_warnings)
        missing_deductee_master_remark = "TDS may applicable update deductee master and recompute"
        if deductee_master_missing and rule and missing_deductee_master_remark not in remarks_parts:
            remarks_parts.append(missing_deductee_master_remark)
        if final_status != "error":
            remarks_parts.append(f"Rate source: {rate_reason}")
        if exception_reason and exception_reason not in remarks_parts:
            remarks_parts.append(exception_reason)
        remarks = "; ".join([x for x in remarks_parts if x]).strip()

        tds_rule_check = bool(rule) and person_type_match and residential_status_match and date_validity and additional_conditions_ok
        validation_checks = {
            "tds_rule": tds_rule_check,
            "tds_rule_found": bool(rule),
            "person_type": person_type_match,
            "residential_status": residential_status_match,
            "transaction_state": not aggregate_tracking_excluded,
            "pan_availability": has_pan,
            "pan_condition": pan_condition_ok,
            "threshold_limits": threshold_passed,
            "section_applicability": section_applicable,
            "exemption_conditions": exemption_not_triggered,
            "lower_nil_conditions": lower_nil_condition_ok,
            "date_validity": date_validity,
            "additional_rule_conditions": additional_conditions_ok,
        }

        audit = {
            "section_identification": section,
            "vendor_mapping": vendor_key,
            "nature_of_transaction_uploaded": uploaded_nature,
            "nature_of_transaction_derived": nature_from_keyword,
            "nature_of_transaction_resolved": resolved_nature,
            "keyword_matched": matched_keyword,
            "keyword_rule_key": keyword_rule_key,
            "applicability_rule_key": str(rule.record_key) if rule else "",
            "pan_used": pan,
            "pan_status": pan_status,
            "pan_required": pan_required,
            "computation_type": computation_type,
            "transaction_threshold": threshold,
            "pan_threshold": pan_threshold,
            "transaction_threshold_passed": transaction_threshold_passed,
            "pan_threshold_passed": pan_threshold_passed,
            "single_threshold_status": single_threshold_status,
            "aggregate_threshold_status": aggregate_threshold_status,
            "aggregate_bucket": aggregate_bucket,
            "aggregate_nature_bucket": nature_bucket,
            "aggregate_expense_bucket": expense_bucket,
            "threshold_considered": threshold_considered,
            "aggregate_running_total_before": round(running_total_before, 2),
            "aggregate_running_total_after": round(running_total_after, 2),
            "aggregate_total_for_pan_nature_fy": round(aggregate_total_for_group, 2),
            "aggregate_threshold_crossed_before": aggregate_threshold_crossed_before,
            "aggregate_threshold_crossed_after": aggregate_threshold_crossed_after,
            "aggregate_breach_applied_on_cumulative": aggregate_breach_applied_on_cumulative,
            "aggregate_candidate_for_threshold_tracking": aggregate_candidate,
            "aggregate_tracking_excluded": aggregate_tracking_excluded,
            "aggregate_previous_unapplied_before": threshold_decision.previous_unapplied_before,
            "aggregate_previous_unapplied_after": threshold_decision.previous_unapplied_after,
            "applied_rate": applied_rate,
            "surcharge_rate": surcharge_rate,
            "cess_rate": cess_rate,
            "base_tds_amount": base_tds_amount,
            "surcharge_amount": surcharge_amount,
            "cess_amount": cess_amount,
            "tds_applicable": tds_applicable,
            "rate_rule": rate_reason,
            "special_flags": special_flags,
            "validation_checks": validation_checks,
            "validation_errors": tx_errors,
            "warnings": tx_warnings,
            "additional_condition_failures": additional_condition_failures,
            "exception_reason": exception_reason,
            "computed_at": datetime.utcnow().isoformat(),
        }
        previous_run_count = int(_safe_float(payload.get("computation_run_count"), 0))
        computation_run_count = max(0, previous_run_count) + 1
        transaction_id, transaction_identity = _compose_transaction_identity(payload, fallback=tx.record_key)
        identity_party_name = str(
            _payload_find_value(
                payload,
                [
                    "party_ledger_name",
                    "Party Ledger Name",
                    "party_name",
                    "party name",
                    "Party name",
                    "against_ledger",
                    "Against Ledger",
                    "against ledger",
                    "particulars",
                    "Particulars",
                    "partname/A/c name",
                    "A/c name",
                ],
                transaction_identity["party_name"],
            )
            or transaction_identity["party_name"]
            or ""
        ).strip()
        identity_party_pan = _normalize_pan(payload.get("party_pan"))
        if not identity_party_pan:
            identity_party_pan = pan
        source_taxable_amount = _safe_float(_payload_find_value(payload, ["taxable_amount", "Taxable amount"], 0), 0)

        tx.payload = {
            **payload,
            "transaction_id": transaction_id or tx.record_key,
            "branch": str(_payload_find_value(payload, ["branch", "Branch", "branch_name", "Branch Name"], "") or "").strip(),
            "accounting_date": transaction_identity["accounting_date"] or _normalize_ymd_date(payload.get("accounting_date")),
            "vch_typ": transaction_identity["vch_typ"] or str(payload.get("vch_typ") or "").strip(),
            "voucher_no": transaction_identity["voucher_no"] or str(payload.get("voucher_no") or tx.record_key or "").strip(),
            "ref_type": str(_payload_find_value(payload, ["ref_type", "Ref type", "Ref Type", "reference_type", "reference type"], "") or "").strip(),
            "ref_data": str(_payload_find_value(payload, ["ref_data", "Ref date", "Ref Date", "ref_date", "reference_date", "reference date"], "") or "").strip(),
            "ref_no": str(_payload_find_value(payload, ["ref_no", "Ref no", "Ref No"], "") or "").strip(),
            "ledger_name": str(payload.get("ledger_name") or payload.get("books_ledger_name") or "").strip(),
            "party_name": identity_party_name,
            "party_pan": identity_party_pan,
            "party_gstin": str(payload.get("party_gstin") or payload.get("vendor_gstin") or payload.get("gstin") or "").strip().upper(),
            "party_tan": str(payload.get("party_tan") or payload.get("vendor_tan") or payload.get("tan") or "").strip().upper(),
            "coa_matched_ledger_name": str(payload.get("coa_matched_ledger_name") or "").strip(),
            "section": section or "UNMAPPED",
            "vendor_key": vendor_key,
            "vendor_pan": pan,
            "financial_year": normalized_fy or fy,
            "deductee_name": deductee_name,
            "nature_of_transaction_uploaded": uploaded_nature,
            "nature_of_transaction_derived": nature_from_keyword,
            "nature_of_transaction": resolved_nature,
            "keyword_matched": matched_keyword,
            "keyword_rule_key": keyword_rule_key,
            "applicability_rule_key": str(rule.record_key) if rule else "",
            "tds_rule_check": tds_rule_check,
            "person_type_used": detected_person,
            "residential_status_used": detected_residential,
            "deductee_type_used": detected_person,
            "deductee_residential_status_used": detected_residential,
            "pan_status": pan_status,
            "threshold_status": threshold_status,
            "threshold_considered": threshold_considered,
            "transaction_threshold": threshold,
            "pan_threshold": pan_threshold,
            "single_transaction_threshold": single_threshold_limit,
            "aggregate_threshold": aggregate_threshold_limit,
            "single_threshold_status": single_threshold_status,
            "aggregate_threshold_status": aggregate_threshold_status,
            "aggregate_bucket": aggregate_bucket,
            "aggregate_nature_bucket": nature_bucket,
            "aggregate_expense_bucket": expense_bucket,
            "aggregate_total_for_pan_nature": aggregate_transaction_value,
            "aggregate_transaction_value": aggregate_transaction_value,
            "aggregate_running_total_before": round(running_total_before, 2),
            "aggregate_running_total_after": round(running_total_after, 2),
            "aggregate_threshold_crossed_before": aggregate_threshold_crossed_before,
            "aggregate_threshold_crossed_after": aggregate_threshold_crossed_after,
            "aggregate_breach_applied_on_cumulative": aggregate_breach_applied_on_cumulative,
            "aggregate_candidate_for_threshold_tracking": aggregate_candidate,
            "aggregate_tracking_excluded": aggregate_tracking_excluded,
            "aggregate_previous_unapplied_before": threshold_decision.previous_unapplied_before,
            "aggregate_previous_unapplied_after": threshold_decision.previous_unapplied_after,
            "tds_applicable": tds_applicable,
            "applied_rate": round(applied_rate, 4),
            "computed_reason": rate_reason,
            "computed_amount": round(taxable, 2),
            "taxable_amount": round(source_taxable_amount, 2),
            "base_tds_amount": base_tds_amount,
            "surcharge_rate": round(surcharge_rate, 4),
            "surcharge_amount": surcharge_amount,
            "cess_rate": round(cess_rate, 4),
            "cess_amount": cess_amount,
            "tds_amount": calculated,
            "calculated_tds": calculated,
            "final_status": final_status,
            "computation_status": computation_status,
            "review_status": review_status,
            "exception_reason": exception_reason,
            "remarks": remarks,
            "special_flags": special_flags,
            "variance_books_vs_calc": variance_books_vs_calc,
            "variance_books_vs_traces": variance_books_vs_traces,
            "variance_traces_vs_calc": variance_traces_vs_calc,
            "variance": variance_books_vs_calc,
            "variance_flag": variance_flag,
            "tolerance": tolerance,
            "round_off": round_off,
            "computation_audit": audit,
            "computation_run_count": computation_run_count,
            "is_recomputed": computation_run_count > 1,
            "last_computed_at": datetime.utcnow().isoformat(),
            "amount": round(amount, 2),
            "taxable_value": round(amount, 2),
        }

        if tx_errors:
            exceptions.append({"transaction": tx.record_key, "errors": tx_errors})

        summary["books_total"] += books_tds
        summary["taxable_amount"] += taxable
        summary["computed_tds"] += calculated
        summary["total_tds_computed"] += calculated
        summary["variance_total"] += variance_books_vs_calc
        if review_status == "pending_review":
            summary["pending_review"] += 1
        if review_status == "approved":
            summary["approved_transactions"] += 1
        if computation_run_count > 1:
            summary["recomputed_transactions"] += 1

        rows.append(
            {
                "transaction": tx.record_key,
                "transaction_id": transaction_id or tx.record_key,
                "branch": str(_payload_find_value(payload, ["branch", "Branch", "branch_name", "Branch Name"], "") or "").strip(),
                "accounting_date": transaction_identity["accounting_date"],
                "vch_typ": transaction_identity["vch_typ"],
                "voucher_no": transaction_identity["voucher_no"] or str(payload.get("voucher_no") or tx.record_key or "").strip(),
                "ref_type": str(_payload_find_value(payload, ["ref_type", "Ref type", "Ref Type", "reference_type", "reference type"], "") or "").strip(),
                "ref_data": str(_payload_find_value(payload, ["ref_data", "Ref date", "Ref Date", "ref_date", "reference_date", "reference date"], "") or "").strip(),
                "ref_no": str(_payload_find_value(payload, ["ref_no", "Ref no", "Ref No"], "") or "").strip(),
                "ledger_name": str(payload.get("ledger_name") or payload.get("books_ledger_name") or "").strip(),
                "party_name": identity_party_name,
                "party_pan": identity_party_pan,
                "party_gstin": str(payload.get("party_gstin") or payload.get("vendor_gstin") or payload.get("gstin") or "").strip().upper(),
                "party_tan": str(payload.get("party_tan") or payload.get("vendor_tan") or payload.get("tan") or "").strip().upper(),
                "coa_matched_ledger_name": str(payload.get("coa_matched_ledger_name") or "").strip(),
                "vendor": vendor_key,
                "deductee_name": deductee_name,
                "pan": identity_party_pan or pan,
                "section": section or "UNMAPPED",
                "uploaded_nature_of_transaction": uploaded_nature,
                "derived_nature_from_keyword": nature_from_keyword,
                "nature_of_transaction": resolved_nature,
                "keyword_matched": matched_keyword,
                "applicability_rule_key": str(rule.record_key) if rule else "",
                "tds_rule_check": tds_rule_check,
                "financial_year": normalized_fy or fy,
                "person_type": detected_person,
                "residential_status": detected_residential,
                "threshold": threshold,
                "threshold_considered": threshold_considered,
                "threshold_status": threshold_status,
                "single_transaction_threshold": single_threshold_limit,
                "aggregate_threshold": aggregate_threshold_limit,
                "single_threshold_status": single_threshold_status,
                "aggregate_threshold_status": aggregate_threshold_status,
                "aggregate_bucket": aggregate_bucket,
                "aggregate_nature_bucket": nature_bucket,
                "aggregate_expense_bucket": expense_bucket,
                "aggregate_total_for_pan_nature": aggregate_transaction_value,
                "aggregate_transaction_value": aggregate_transaction_value,
                "aggregate_running_total_before": round(running_total_before, 2),
                "aggregate_running_total_after": round(running_total_after, 2),
                "aggregate_threshold_crossed_before": aggregate_threshold_crossed_before,
                "aggregate_threshold_crossed_after": aggregate_threshold_crossed_after,
                "aggregate_breach_applied_on_cumulative": aggregate_breach_applied_on_cumulative,
                "aggregate_candidate_for_threshold_tracking": aggregate_candidate,
                "aggregate_tracking_excluded": aggregate_tracking_excluded,
                "aggregate_previous_unapplied_before": threshold_decision.previous_unapplied_before,
                "aggregate_previous_unapplied_after": threshold_decision.previous_unapplied_after,
                "applied_rate": round(applied_rate, 4),
                "taxable_amount": round(source_taxable_amount, 2),
                "computed_amount": round(taxable, 2),
                "base_tds_amount": base_tds_amount,
                "surcharge_rate": round(surcharge_rate, 4),
                "surcharge_amount": surcharge_amount,
                "cess_rate": round(cess_rate, 4),
                "cess_amount": cess_amount,
                "tds_applicable": tds_applicable,
                "tds_amount": calculated,
                "calculated_tds": calculated,
                "books_tds": books_tds,
                "variance": variance_books_vs_calc,
                "review_status": review_status,
                "final_status": final_status,
                "computation_status": computation_status,
                "status": review_status if review_status in {"approved", "rejected"} else final_status,
                "exception_reason": exception_reason,
                "remarks": remarks,
                "special_flags": special_flags,
                "variance_flag": variance_flag,
                "errors": tx_errors,
                "data_ingestion_batch": str(payload.get("data_ingestion_batch") or payload.get("data_ingestion_upload_id") or ""),
                "data_ingestion_book": str(payload.get("data_ingestion_book") or payload.get("data_ingestion_file_name") or ""),
            }
        )

    db.commit()
    return {
        "count": len(transactions),
        "summary": {k: round(v, 2) if isinstance(v, float) else v for k, v in summary.items()},
        "rows": rows,
        "exceptions": exceptions,
    }


def _validate_transactions(db: Session, company_id: int, rows: list[dict[str, Any]]) -> dict[str, Any]:
    applicability_payload_rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == "applicability_master",
            TdsRecord.status != "deleted",
        )
        .yield_per(500)
    )
    category_to_section: dict[str, str] = {}
    for rule_key, payload_value in applicability_payload_rows:
        payload = dict(payload_value or {})
        section_key = str(rule_key or "").strip()
        for cat in payload.get("expense_categories", []):
            if section_key:
                category_to_section[_normalize_key(cat)] = section_key

    prepared_rows: list[dict[str, Any]] = []
    candidate_record_keys: list[str] = []
    seen_hashes: set[str] = set()
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    duplicates: list[int] = []

    for index, row in enumerate(rows, start=2):
        payload = {str(k).strip(): v for k, v in row.items()}
        legacy_reference = str(
            _payload_find_value(
                payload,
                ["record_key", "edox_id", "EDOX ID", "edox id", "transaction_id", "voucher_no", "voucher ref no", "vch no", "invoice_no", "invoice no", "invoice number", "id"],
                "",
            )
            or ""
        ).strip()
        edox_id = str(_payload_find_value(payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip()
        transaction_id, identity = _compose_transaction_identity(payload, fallback=legacy_reference or f"TXN-{index}")
        accounting_date = identity["accounting_date"]
        vch_typ = identity["vch_typ"]
        voucher_no = identity["voucher_no"] or legacy_reference
        party_name = identity["party_name"]
        party_pan = identity["party_pan"]
        record_key = _truncate_record_key(transaction_id, max_length=128) or _truncate_record_key(
            voucher_no or legacy_reference or f"TXN-{index}",
            max_length=128,
        )
        vendor_code = str(
            _payload_find_value(
                payload,
                ["vendor_code", "vendor_key", "party_pan", "party pan", "vendor_pan", "pan"],
                "",
            )
            or ""
        ).strip()
        expense_category = str(
            _payload_find_value(
                payload,
                ["expense_category", "expense_head_classification", "expense head", "expense a/cs classification", "expense_acs_classification"],
                "",
            )
            or ""
        ).strip()
        section = str(
            _payload_find_value(
                payload,
                ["section", "section no", "section_code", "section number", "tds_section", "party_head_classification", "party - head classification"],
                "",
            )
            or ""
        ).strip()
        amount = resolve_taxable_base_amount(payload, 0.0)
        books_tds = _safe_float(
            _payload_find_value(
                payload,
                ["books_tds", "tds_payable_amount", "tds payable amount", "tds_receivable_amount", "tds_amount", "tds amount"],
                0,
            )
        )
        mapped_section = category_to_section.get(_normalize_key(expense_category), "")
        final_section = section or mapped_section
        dup_hash = _row_hash([record_key, voucher_no, vendor_code, amount, books_tds, expense_category])
        prepared = {
            "row_number": index,
            "payload": payload,
            "record_key": record_key,
            "transaction_id": transaction_id,
            "edox_id": edox_id,
            "accounting_date": accounting_date,
            "vch_typ": vch_typ,
            "voucher_no": voucher_no,
            "party_name": party_name,
            "party_pan": party_pan,
            "vendor_code": vendor_code,
            "expense_category": expense_category,
            "section": final_section,
            "mapped_section": mapped_section,
            "amount": amount,
            "books_tds": books_tds,
            "dup_hash": dup_hash,
        }
        prepared_rows.append(prepared)
        if record_key:
            candidate_record_keys.append(record_key)

    existing_keys = set(
        _find_records_by_keys(
            db,
            company_id,
            "transaction",
            candidate_record_keys,
        ).keys()
    )

    for prepared in prepared_rows:
        payload = prepared["payload"]
        record_key = str(prepared["record_key"] or "").strip()
        amount = _safe_float(prepared["amount"])
        books_tds = _safe_float(prepared["books_tds"])
        voucher_no = str(prepared["voucher_no"] or "").strip()
        expense_category = str(prepared["expense_category"] or "").strip()
        dup_hash = str(prepared["dup_hash"] or "").strip()
        row_number = int(prepared["row_number"])

        row_errors: list[tuple[str, str]] = []
        if amount <= 0:
            row_errors.append(("INVALID_AMOUNT", "Amount should be greater than zero"))
        if dup_hash in seen_hashes or (record_key and record_key in existing_keys):
            row_errors.append(("DUPLICATE", "Duplicate transaction detected"))
            duplicates.append(row_number)
        if dup_hash:
            seen_hashes.add(dup_hash)

        normalized = {
            **payload,
            "transaction_id": str(prepared["transaction_id"] or record_key).strip(),
            "edox_id": str(prepared["edox_id"] or _payload_find_value(payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip(),
            "accounting_date": str(prepared["accounting_date"] or "").strip(),
            "vch_typ": str(prepared["vch_typ"] or "").strip(),
            "record_key": record_key,
            "voucher_no": voucher_no or record_key,
            "invoice_date": _normalize_ymd_date(_payload_find_value(payload, ["invoice_date", "Invoice date"])),
            "invoice_no": str(_payload_find_value(payload, ["invoice_no", "Invoice no", "Invoice number"], "") or ""),
            "party_name": str(prepared["party_name"] or "").strip(),
            "party_pan": str(prepared["party_pan"] or "").strip(),
            "party_tan": str(_payload_find_value(payload, ["party_tan", "party tan", "Party TAN"], "") or ""),
            "party_acs_classification": str(_payload_find_value(payload, ["party_acs_classification", "Party A/cs Classification"], "") or ""),
            "party_head_classification": str(_payload_find_value(payload, ["party_head_classification", "Party - Head Classification"], "") or ""),
            "books_ledger_name": str(_payload_find_value(payload, ["books_ledger_name", "Books Ledger Name", "ledger_name", "ledger name"], "") or ""),
            "expense_acs_classification": str(_payload_find_value(payload, ["expense_acs_classification", "Expense A/cs Classification", "Expense Head"], "") or ""),
            "expense_head_classification": str(_payload_find_value(payload, ["expense_head_classification", "Expense - Head Classification", "Expense Head"], "") or ""),
            "taxable_value": amount,
            "gst_amount": _safe_float(_payload_find_value(payload, ["gst_amount", "gst amount", "GST"], 0)),
            "other": _safe_float(_payload_find_value(payload, ["other", "others", "Others"], 0)),
            "total_invoice_amount": _safe_float(_payload_find_value(payload, ["total_invoice_amount", "Total invoice amount", "Total Invoice value"], 0)),
            "tds_rate": _safe_float(_payload_find_value(payload, ["tds_rate", "tds rate", "TDS Rate"], 0)),
            "tds_deducted_date": _normalize_ymd_date(
                _payload_find_value(
                    payload,
                    ["tds_deducted_date", "tds deducted date", "TDS Deducted Date", "deduction_date", "Deduction Date"],
                )
            ),
            "tds_payable_amount": _safe_float(_payload_find_value(payload, ["tds_payable_amount", "TDS Payable amount", "TDS Amount"], 0)),
            "tds_receivable_amount": _safe_float(_payload_find_value(payload, ["tds_receivable_amount", "TDS Receivable amount"], 0)),
            "narration": str(_payload_find_value(payload, ["narration", "Narration", "description", "remarks"], "") or ""),
            "quarter": str(_payload_find_value(payload, ["quarter", "Quarter"], "") or ""),
            "financial_year": str(_payload_find_value(payload, ["financial_year", "fy", "fy (filing)", "FY (FILING)"], "") or ""),
            "vendor_code": str(prepared["vendor_code"] or "").strip(),
            "expense_category": expense_category,
            "section": str(prepared["section"] or "").strip(),
            "mapped_section": str(prepared["mapped_section"] or "").strip(),
            "amount": amount,
            "books_tds": books_tds,
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)

        for code, msg in row_errors:
            errors.append({"row_number": row_number, "error_code": code, "message": msg, "row_data": normalized})

    return {"preview_rows": preview, "errors": errors, "duplicates": duplicates}


def _validate_ledger(
    db: Session,
    company_id: int,
    rows: list[dict[str, Any]],
    progress_callback: Callable[[int, int, str], None] | None = None,
) -> dict[str, Any]:
    total_rows = max(1, len(rows))

    def _report(processed_rows: int, message: str) -> None:
        if not progress_callback:
            return
        safe_processed = max(0, min(processed_rows, total_rows))
        try:
            progress_callback(safe_processed, total_rows, message)
        except Exception:
            # Progress callback should never fail the actual validation.
            return

    _report(0, "Preparing duplicate checks...")
    existing_keys: set[str] = set()
    existing_dup_hashes: dict[str, dict[str, Any]] = {}
    warnings: list[str] = []
    existing_ledger_filter = (
        TdsRecord.company_id == company_id,
        TdsRecord.record_type == "ledger_entry",
        TdsRecord.status != "deleted",
    )
    existing_row_count = int(db.query(func.count(TdsRecord.id)).filter(*existing_ledger_filter).scalar() or 0)
    deep_scan_enabled = LEDGER_VALIDATE_DEEP_DUP_SCAN_LIMIT <= 0 or existing_row_count <= LEDGER_VALIDATE_DEEP_DUP_SCAN_LIMIT

    if deep_scan_enabled:
        _report(0, "Scanning saved ledger data for duplicates...")
        existing_rows = (
            db.query(TdsRecord.record_key, TdsRecord.payload)
            .filter(*existing_ledger_filter)
            .yield_per(1000)
        )
        for fallback_existing_key_raw, existing_payload_value in existing_rows:
            existing_payload = dict(existing_payload_value or {})
            fallback_existing_key = str(fallback_existing_key_raw or "").strip()
            resolved_existing_key, existing_identity = _resolve_ledger_record_key(existing_payload, fallback=fallback_existing_key)
            if fallback_existing_key:
                existing_keys.add(fallback_existing_key)
            if resolved_existing_key:
                existing_keys.add(resolved_existing_key)
            existing_entry_type = str(
                _payload_find_value(existing_payload, ["entry_type", "manual_classification", "tagging", "Tagging"], "")
                or ""
            ).strip().lower()
            existing_dup_hash = _row_hash(
                [
                    existing_identity["accounting_date"],
                    existing_identity["voucher_type"],
                    existing_identity["voucher_no"],
                    existing_identity["ref_type"],
                    existing_identity["ref_no"],
                    existing_identity["branch"],
                    existing_identity["ledger_name"],
                    existing_identity["against_ledger"],
                    existing_identity["debit_amount"],
                    existing_identity["credit_amount"],
                    existing_identity["amount"],
                    existing_identity["party_pan"],
                    existing_identity["against_invoice_no"],
                    existing_identity["against_invoice_date"],
                    existing_entry_type,
                ]
            )
            if existing_dup_hash not in existing_dup_hashes:
                existing_dup_hashes[existing_dup_hash] = {
                    "record_key": str(fallback_existing_key or resolved_existing_key or "").strip(),
                    "identity": existing_identity,
                }
    else:
        _report(0, "Using optimized duplicate scan for large saved ledger data...")
        candidate_ledger_keys: set[str] = set()
        for index, source_row in enumerate(rows, start=2):
            payload = {str(k).strip(): v for k, v in (source_row or {}).items()}
            candidate_fallback = str(
                _payload_find_value(
                    payload,
                    [
                        "reference",
                        "Reference",
                        "ref_no",
                        "Ref No",
                        "ref no",
                        "reference no",
                        "reference number",
                        "voucher_no",
                        "Voucher Number",
                        "id",
                    ],
                    f"LEDGER-{index}",
                )
                or f"LEDGER-{index}"
            ).strip()
            candidate_key, _ = _resolve_ledger_record_key(payload, fallback=candidate_fallback)
            if candidate_key:
                candidate_ledger_keys.add(candidate_key)
            if candidate_fallback:
                candidate_ledger_keys.add(candidate_fallback)
        existing_keys = set(
            _find_records_by_keys(
                db,
                company_id,
                "ledger_entry",
                list(candidate_ledger_keys),
            ).keys()
        )
        warnings.append(
            (
                f"Deep duplicate scan skipped for performance because saved ledger rows are {existing_row_count} "
                f"(limit: {LEDGER_VALIDATE_DEEP_DUP_SCAN_LIMIT}). Record-key duplicate checks are still applied."
            )
        )
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    ignored: list[dict[str, Any]] = []
    seen: set[str] = set()
    seen_hash_info: dict[str, dict[str, Any]] = {}
    generated_voucher_sequence = 0
    generated_voucher_by_scope: dict[str, str] = {}
    existing_generated_voucher_tokens: set[str] = set()
    scoped_voucher_value_by_scope: dict[str, str] = {}
    voucher_no_aliases = [
        "voucher_no",
        "Voucher Number",
        "voucher number",
        "voucher no",
        "Voucher No",
        "Voucher no",
        "vch no",
        "Vch No",
        "Vch No.",
        "vch_no",
        "vchno",
    ]
    accounting_date_aliases = ["accounting_date", "Accounting date", "acounting date", "date", "voucher_date", "accounted_date"]
    voucher_type_aliases = ["voucher_type", "Voucher type", "vch_typ", "vch typ", "Vch Type"]
    ledger_name_aliases = ["books_ledger_name", "TDS Ledger name", "tds ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"]
    party_name_aliases = [
        "party_name",
        "partname/A/c name",
        "Partname/A/c name",
        "party name",
        "a/c name",
        "vendor_name",
        "deductee_name",
        "against_ledger",
        "Against Ledger",
        "against ledger",
        "particulars",
        "Particulars",
    ]
    against_ledger_aliases = ["against_ledger", "Against Ledger", "against ledger", "particulars", "Particulars", "party_name", "partname/A/c name"]
    branch_aliases = ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"]

    def _voucher_scope_key(branch_value: str, accounting_date_value: str, voucher_type_value: str) -> str:
        branch_key = _normalize_key(branch_value) or "__blank_branch__"
        date_key = str(accounting_date_value or "").strip() or "__blank_date__"
        voucher_type_key = _normalize_key(voucher_type_value) or "__blank_vtype__"
        return f"{branch_key}|{date_key}|{voucher_type_key}"

    def _seed_scope_voucher_token(scope_key: str, voucher_value: str) -> None:
        nonlocal generated_voucher_sequence
        token = _normalize_key(voucher_value)
        if not token:
            return
        if scope_key and scope_key not in scoped_voucher_value_by_scope:
            scoped_voucher_value_by_scope[scope_key] = str(voucher_value or "").strip()
        generated_match = re.fullmatch(r"(?:blank|edox)#\s*(\d+)", str(voucher_value or "").strip(), flags=re.IGNORECASE)
        if generated_match:
            existing_generated_voucher_tokens.add(token)
            generated_voucher_sequence = max(generated_voucher_sequence, int(generated_match.group(1)))

    def _voucher_scope_from_payload(payload: dict[str, Any]) -> str:
        accounting_date_value = _normalize_ymd_date(_payload_find_value(payload, accounting_date_aliases, ""))
        voucher_type_value = str(_payload_find_value(payload, voucher_type_aliases, "") or "").strip()
        ledger_name_value = str(_payload_find_value(payload, ledger_name_aliases, "") or "").strip()
        party_name_value = str(_payload_find_value(payload, party_name_aliases, "") or "").strip()
        against_ledger_value = str(_payload_find_value(payload, against_ledger_aliases, party_name_value) or party_name_value or "").strip()
        branch_value = str(_payload_find_value(payload, branch_aliases, "") or "").strip()
        if not branch_value:
            branch_value = _extract_branch_hint(ledger_name_value, against_ledger_value, party_name_value)
        return _voucher_scope_key(branch_value, accounting_date_value, voucher_type_value)
    # Performance: only look up trace keys that can actually match this upload,
    # instead of loading every saved traces record key for the entity.
    candidate_trace_keys: set[str] = set()
    for source_row in rows:
        payload = {str(k).strip(): v for k, v in (source_row or {}).items()}
        candidate_reference = str(
            _payload_find_value(
                payload,
                [
                    "reference",
                    "Reference",
                    "ref_no",
                    "Ref No",
                    "ref no",
                    "reference no",
                    "reference number",
                    "voucher_no",
                    "Voucher Number",
                    "id",
                ],
                "",
            )
            or ""
        ).strip()
        candidate_voucher_no = str(
            _payload_find_value(
                payload,
                [
                    "voucher_no",
                    "Voucher Number",
                    "voucher number",
                    "vch no",
                    "Vch No",
                    "Vch No.",
                    "ref_no",
                    "Ref No",
                    "ref no",
                    "reference no",
                    "reference number",
                    "reference",
                    "id",
                ],
                "",
            )
            or ""
        ).strip()
        if candidate_reference:
            candidate_trace_keys.add(candidate_reference)
        if candidate_voucher_no:
            candidate_trace_keys.add(candidate_voucher_no)
        candidate_explicit_voucher = str(
            _payload_find_value(
                payload,
                voucher_no_aliases,
                "",
            )
            or ""
        ).strip()
        if candidate_explicit_voucher:
            _seed_scope_voucher_token(_voucher_scope_from_payload(payload), candidate_explicit_voucher)

    traces_keys = set(
        _find_records_by_keys(
            db,
            company_id,
            "traces",
            list(candidate_trace_keys),
        ).keys()
    )

    classification_alias_map = {
        "opening": "opening",
        "opening balance": "opening",
        "deduction": "deduction",
        "tds deduction": "deduction",
        "payment": "payment",
        "transfer": "transfer",
        "adjustment": "adjustment",
        "reversal": "adjustment",
        "others": "others",
        "other": "others",
    }

    for index, row in enumerate(rows, start=2):
        processed_rows = index - 1
        payload = {str(k).strip(): v for k, v in row.items()}
        accounting_date = _normalize_ymd_date(
            _payload_find_value(payload, accounting_date_aliases)
        )
        ledger_name = str(
            _payload_find_value(
                payload,
                ledger_name_aliases,
                "",
            )
            or ""
        ).strip()
        voucher_type = str(_payload_find_value(payload, voucher_type_aliases, "") or "").strip()
        ref_type = str(
            _payload_find_value(
                payload,
                ["ref_type", "Ref Type", "ref type", "reference_type", "reference type", "bill_ref_type", "bill ref type"],
                "",
            )
            or ""
        ).strip()
        party_name = str(
            _payload_find_value(
                payload,
                party_name_aliases,
                "",
            )
            or ""
        ).strip()
        against_ledger = str(
            _payload_find_value(
                payload,
                against_ledger_aliases,
                party_name,
            )
            or party_name
            or ""
        ).strip()
        branch = str(
            _payload_find_value(
                payload,
                branch_aliases,
                "",
            )
            or ""
        ).strip()
        if not branch:
            branch = _extract_branch_hint(ledger_name, against_ledger, party_name)
        scope_key = _voucher_scope_key(branch, accounting_date, voucher_type)
        voucher_no = str(
            _payload_find_value(
                payload,
                voucher_no_aliases,
                "",
            )
            or ""
        ).strip()
        if voucher_no:
            _seed_scope_voucher_token(scope_key, voucher_no)
        else:
            scoped_existing_voucher = str(scoped_voucher_value_by_scope.get(scope_key) or "").strip()
            if scoped_existing_voucher:
                voucher_no = scoped_existing_voucher
            else:
                generated_for_scope = generated_voucher_by_scope.get(scope_key)
                if not generated_for_scope:
                    while True:
                        generated_voucher_sequence += 1
                        candidate_generated_voucher = f"Blank#{generated_voucher_sequence}"
                        candidate_key = _normalize_key(candidate_generated_voucher)
                        if candidate_key and candidate_key not in existing_generated_voucher_tokens:
                            generated_for_scope = candidate_generated_voucher
                            generated_voucher_by_scope[scope_key] = candidate_generated_voucher
                            scoped_voucher_value_by_scope.setdefault(scope_key, candidate_generated_voucher)
                            existing_generated_voucher_tokens.add(candidate_key)
                            break
                voucher_no = str(generated_for_scope or "").strip()
        ref_no_aliases = ["ref_no", "Ref No", "ref no", "reference_no", "reference no", "reference number", "ref number", "bill ref no"]
        raw_ref_no = _payload_find_value_preserve_blank(payload, ref_no_aliases, None)
        ref_no = str(voucher_no or "").strip() if raw_ref_no is None else str(raw_ref_no or "").strip()
        reference = str(
            _payload_find_value(
                payload,
                [
                    "reference",
                    "Reference",
                    "ref_no",
                    "Ref No",
                    "ref no",
                    "reference no",
                    "reference number",
                    "voucher_no",
                    "Voucher Number",
                    "id",
                ],
                ref_no or voucher_no,
            )
            or ref_no
            or voucher_no
            or ""
        ).strip()
        party_pan = _normalize_pan(_payload_find_value(payload, ["party_pan", "Party PAN", "pan", "PAN"], ""))
        debit_amount = _safe_float(_payload_find_value(payload, ["debit_amount", "Debit Amount", "debit"], 0))
        credit_amount = _safe_float(_payload_find_value(payload, ["credit_amount", "Credit Amount", "credit"], 0))
        amount = _safe_float(_payload_find_value(payload, ["amount", "Amount"], debit_amount - credit_amount))
        if abs(amount) < 1e-9:
            if abs(debit_amount) > 1e-9 and abs(credit_amount) < 1e-9:
                amount = debit_amount
            elif abs(credit_amount) > 1e-9 and abs(debit_amount) < 1e-9:
                amount = -credit_amount
        against_invoice_no = str(
            _payload_find_value(
                payload,
                ["against_invoice_no", "against INvoice no", "against Invoice no", "against invoice number", "invoice_no", "Invoice no"],
                "",
            )
            or ""
        ).strip()
        against_invoice_date = _normalize_ymd_date(
            _payload_find_value(payload, ["against_invoice_date", "against Invoice date", "invoice_date", "Invoice date"], "")
        )
        opening_date = _normalize_ymd_date(
            _payload_find_value(
                payload,
                ["opening_date", "Opening Date", "opening date", "Opening date"],
                "",
            )
        )
        closing_date = _normalize_ymd_date(
            _payload_find_value(
                payload,
                ["closing_date", "Closing Date", "closing date", "Closing date"],
                "",
            )
        )
        ledger_period_start = _normalize_ymd_date(
            _payload_find_value(
                payload,
                ["ledger_period_start", "Ledger period start", "Period Start", "period_start", "opening_date", "Opening Date"],
                opening_date,
            )
        )
        ledger_period_end = _normalize_ymd_date(
            _payload_find_value(
                payload,
                ["ledger_period_end", "Ledger period end", "Period End", "period_end", "closing_date", "Closing Date"],
                closing_date,
            )
        )
        opening_balance_raw = _payload_find_value_strict(
            payload,
            [
                "opening_balance",
                "Opening balance",
                "Opening Balance",
                "opening balance",
                "opening amount",
                "Opening amount",
                "Opening Amount",
            ],
            None,
        )
        closing_balance_raw = _payload_find_value_strict(
            payload,
            [
                "closing_balance",
                "Closing balance",
                "Closing Balance",
                "closing balance",
                "closing amount",
                "Closing amount",
                "Closing Amount",
            ],
            None,
        )
        opening_balance_value: float | str = ""
        if opening_balance_raw is not None and str(opening_balance_raw).strip() != "":
            opening_balance_value = round(_coerce_signed_balance_amount(opening_balance_raw), 2)
        closing_balance_value: float | str = ""
        if closing_balance_raw is not None and str(closing_balance_raw).strip() != "":
            closing_balance_value = round(_coerce_signed_balance_amount(closing_balance_raw), 2)
        tagging_raw = str(
            _payload_find_value(payload, ["tagging", "Tagging", "manual_classification", "entry_type"], "")
            or ""
        ).strip()
        manual_class = classification_alias_map.get(tagging_raw.lower(), tagging_raw.lower())
        ignore = str(_payload_find_value(payload, ["ignore", "Ignore"], "") or "").strip().lower() in {"yes", "true", "1"}
        narration = str(_payload_find_value(payload, ["narration", "Narration", "description", "remarks"], "") or "").strip()
        classify_payload = {
            **payload,
            "entry_type": manual_class or tagging_raw,
            "voucher_type": voucher_type,
            "reference": reference,
            "ref_type": ref_type,
            "ref_no": ref_no,
            "narration": narration,
        }
        auto_class = _classify_ledger_entry(classify_payload)
        final_class = manual_class or auto_class
        fallback_record_key = reference or voucher_no or f"LEDGER-{index}"
        identity_payload = {**payload, "voucher_no": voucher_no}
        record_key, ledger_identity = _resolve_ledger_record_key(identity_payload, fallback=fallback_record_key)
        dup_hash = _row_hash(
            [
                ledger_identity["accounting_date"] or accounting_date,
                ledger_identity["voucher_type"] or voucher_type,
                ledger_identity["voucher_no"] or voucher_no,
                ledger_identity["ref_type"] or ref_type,
                ledger_identity["ref_no"] or ref_no,
                ledger_identity["branch"] or branch,
                ledger_identity["ledger_name"] or ledger_name,
                ledger_identity["against_ledger"] or against_ledger,
                ledger_identity["debit_amount"],
                ledger_identity["credit_amount"],
                ledger_identity["amount"],
                ledger_identity["party_pan"] or party_pan,
                ledger_identity["against_invoice_no"] or against_invoice_no,
                ledger_identity["against_invoice_date"] or against_invoice_date,
                final_class,
            ]
        )
        auto_tagged = bool(reference and reference in traces_keys) or bool(voucher_no and voucher_no in traces_keys)

        normalized = {
            **payload,
            "record_key": record_key,
            "reference": reference or ref_no or voucher_no or record_key,
            "accounting_date": accounting_date,
            "date": accounting_date,
            "books_ledger_name": ledger_name,
            "ledger_name": ledger_name,
            "voucher_type": voucher_type,
            "voucher_no": voucher_no or ref_no or reference or record_key,
            "branch": branch,
            "ref_type": ref_type,
            "ref_no": ref_no,
            "party_name": party_name or against_ledger,
            "against_ledger": against_ledger or party_name,
            "particulars": against_ledger or party_name,
            "party_pan": party_pan,
            "pan": party_pan,
            "debit_amount": round(debit_amount, 2),
            "credit_amount": round(credit_amount, 2),
            "amount": round(amount, 2),
            "against_invoice_no": against_invoice_no,
            "against_invoice_date": against_invoice_date,
            "opening_date": opening_date,
            "closing_date": closing_date,
            "ledger_period_start": ledger_period_start or opening_date,
            "ledger_period_end": ledger_period_end or closing_date,
            "opening_balance": opening_balance_value,
            "closing_balance": closing_balance_value,
            "tagging": tagging_raw or final_class,
            "entry_type": final_class,
            "auto_classification": auto_class,
            "manual_classification": manual_class,
            "manual_override": bool(manual_class),
            "auto_tagged": auto_tagged,
            "narration": narration,
            "ignore": ignore,
        }
        resolved_fy = _resolve_payload_financial_year(
            {
                **normalized,
                "opening_date": _payload_find_value(payload, ["opening_date", "Opening Date"], ""),
                "closing_date": _payload_find_value(payload, ["closing_date", "Closing Date"], ""),
            }
        )
        if resolved_fy:
            normalized["financial_year"] = resolved_fy

        if ignore:
            ignored_row = {**normalized, "status": "ignored"}
            ignored.append(ignored_row)
            preview.append(ignored_row)
            _report(processed_rows, f"Validating rows... {processed_rows}/{len(rows)}")
            continue

        row_errors: list[tuple[str, str]] = []
        if abs(amount) < 1e-9:
            row_errors.append(("INVALID_AMOUNT", "Ledger amount cannot be zero"))
        duplicate_reasons: list[str] = []
        if dup_hash in seen:
            prior = seen_hash_info.get(dup_hash) or {}
            prior_row_number = prior.get("row_number")
            prior_record_key = str(prior.get("record_key") or "").strip()
            prior_identity = prior.get("identity") if isinstance(prior.get("identity"), dict) else {}
            prior_signature = _ledger_duplicate_identity_text(prior_identity or ledger_identity)
            upload_reason = (
                f"matches upload row {prior_row_number}"
                if prior_row_number
                else "matches another upload row"
            )
            if prior_record_key:
                upload_reason += f" (record key: {prior_record_key})"
            if prior_signature:
                upload_reason += f" [{prior_signature}]"
            # Upload rows can legitimately repeat for the same voucher / ledger line.
            # Keep these rows and surface as warnings instead of invalidating them.
            warnings.append(f"Upload row {index} repeated: {upload_reason}. Row retained.")
        if record_key in existing_keys:
            if record_key:
                duplicate_reasons.append(f"record key '{record_key}' already exists in saved ledger data")
            else:
                duplicate_reasons.append("record key already exists in saved ledger data")
        if dup_hash in existing_dup_hashes:
            existing_match = existing_dup_hashes.get(dup_hash) or {}
            existing_record_key = str(existing_match.get("record_key") or "").strip()
            existing_identity = existing_match.get("identity") if isinstance(existing_match.get("identity"), dict) else {}
            existing_signature = _ledger_duplicate_identity_text(existing_identity or ledger_identity)
            saved_reason = "matches an existing saved ledger entry"
            if existing_record_key:
                saved_reason += f" (record key: {existing_record_key})"
            if existing_signature:
                saved_reason += f" [{existing_signature}]"
            duplicate_reasons.append(saved_reason)
        if duplicate_reasons:
            row_errors.append(("DUPLICATE", f"Duplicate ledger entry detected: {'; '.join(duplicate_reasons)}"))
        seen.add(dup_hash)
        if dup_hash and dup_hash not in seen_hash_info:
            seen_hash_info[dup_hash] = {
                "row_number": index,
                "record_key": record_key,
                "identity": ledger_identity,
            }
        normalized["status"] = "invalid" if row_errors else "valid"
        preview.append(normalized)
        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})
        _report(processed_rows, f"Validating rows... {processed_rows}/{len(rows)}")

    _report(total_rows, "Ledger validation completed.")

    return {"preview_rows": preview, "errors": errors, "ignored_rows": ignored, "warnings": warnings}


def _validate_chart_of_accounts(rows: list[dict[str, Any]], default_branch: str = "") -> dict[str, Any]:
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    seen: set[str] = set()
    fallback_branch = str(default_branch or "").strip()

    for index, row in enumerate(rows, start=2):
        payload = {str(k).strip(): v for k, v in row.items()}
        ledger_name = str(
            _payload_find_value(
                payload,
                ["ledger_name", "Ledger name", "Ledger Name", "books_ledger_name", "Books Ledger Name", "TDS Ledger name"],
                "",
            )
            or ""
        ).strip()
        hierarchy = str(
            _payload_find_value(
                payload,
                ["hierarchy", "Hierarchy", "group_name", "Group Name", "parent_group", "Parent Group"],
                "",
            )
            or ""
        ).strip()
        pan = _normalize_pan(_payload_find_value(payload, ["pan", "PAN", "party_pan", "Party PAN"], ""))
        gstin = str(_payload_find_value(payload, ["gstin", "GSTIN", "party_gstin", "Party GSTIN"], "") or "").strip().upper()
        tan = str(_payload_find_value(payload, ["tan", "TAN", "party_tan", "Party TAN"], "") or "").strip().upper()
        branch = str(
            _payload_find_value(
                payload,
                ["branch", "Branch", "branch_name", "Branch Name", "branch name", "tally_branch", "Tally Branch"],
                fallback_branch,
            )
            or fallback_branch
        ).strip()

        row_errors: list[tuple[str, str]] = []
        if not ledger_name:
            row_errors.append(("MISSING_LEDGER_NAME", "Ledger name is required"))

        dedupe_key = _normalize_key(f"{ledger_name}|{hierarchy}")
        if dedupe_key and dedupe_key in seen:
            row_errors.append(("DUPLICATE", "Duplicate Ledger name and Hierarchy combination in upload"))
        if dedupe_key:
            seen.add(dedupe_key)

        primary_group, secondary_group = _coa_extract_groups(hierarchy)
        category = _coa_infer_category(ledger_name, hierarchy, primary_group, secondary_group)

        normalized = {
            **payload,
            "ledger_name": ledger_name,
            "hierarchy": hierarchy,
            "pan": pan,
            "gstin": gstin,
            "tan": tan,
            "branch": branch,
            "Branch Name": branch,
            "primary_group": primary_group,
            "secondary_group": secondary_group,
            "category": category,
            "mapping_update": "auto",
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)

        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})

    return {"preview_rows": preview, "errors": errors}


def _coa_split_hierarchy(hierarchy: Any) -> list[str]:
    text = str(hierarchy or "").strip()
    if not text:
        return []
    parts = [str(part or "").strip() for part in text.split("->")]
    return [part for part in parts if part]


def _coa_extract_groups(hierarchy: Any) -> tuple[str, str]:
    parts = _coa_split_hierarchy(hierarchy)
    if not parts:
        return "", ""
    working = list(parts)
    while working:
        last = str(working[-1]).strip()
        canonical = _canonical_field_key(last)
        if canonical in {"primary", "x0004primary", "groupprimary"} or canonical.endswith("primary"):
            working.pop()
            continue
        break
    if not working:
        return "", ""
    primary = str(working[-1]).strip()
    secondary = str(working[-2]).strip() if len(working) >= 2 else ""
    return primary, secondary


def _normalize_coa_category(value: Any) -> str:
    raw = str(value or "").strip()
    canonical = _canonical_field_key(raw)
    if canonical in {"capital", "equity", "sharecapital", "reserves", "reserve", "surplus"}:
        return "Capital"
    if canonical in {"liability", "liabilities", "currentliabilities", "noncurrentliabilities", "payable", "creditors", "loan"}:
        return "Liabilities"
    if canonical in {"asset", "assets", "currentassets", "noncurrentassets", "fixedasset", "inventory", "receivable", "debtors"}:
        return "Asset"
    if canonical in {"income", "revenue", "sales", "turnover", "otherincome", "gain"}:
        return "Income"
    if canonical in {"expense", "expenses", "cost", "cogs", "purchase", "purchases", "depreciation", "salary"}:
        return "Expense"
    if raw in {"Capital", "Liabilities", "Asset", "Income", "Expense"}:
        return raw
    return ""


def _coa_infer_category(ledger_name: Any, hierarchy: Any, primary_group: Any = "", secondary_group: Any = "") -> str:
    ledger = _canonical_field_key(ledger_name)
    hierarchy_text = _canonical_field_key(hierarchy)
    primary = _canonical_field_key(primary_group)
    secondary = _canonical_field_key(secondary_group)
    joined = " ".join([ledger, hierarchy_text, primary, secondary]).strip()
    if not joined:
        return "Expense"

    capital_hints = {
        "capital", "equity", "sharecapital", "reserves", "reserve", "surplus", "proprietor", "partnercapital", "partnerscapital",
    }
    liabilities_hints = {
        "liabilities", "liability", "creditors", "payable", "loan", "borrowings", "overdraft", "provisions", "duties", "taxpayable",
    }
    asset_hints = {
        "assets", "asset", "fixedasset", "currentassets", "cash", "bank", "inventory", "stock", "receivable", "debtors", "advance", "deposit", "prepaid",
    }
    income_hints = {
        "income", "revenue", "sales", "turnover", "otherincome", "interestincome", "commissionincome", "gain",
    }
    expense_hints = {
        "expense", "expenses", "cost", "cogs", "purchase", "purchases", "salary", "wages", "depreciation", "rent", "interestexpense", "admin",
    }

    for hint in capital_hints:
        if hint in joined:
            return "Capital"
    for hint in liabilities_hints:
        if hint in joined:
            return "Liabilities"
    for hint in asset_hints:
        if hint in joined:
            return "Asset"
    for hint in income_hints:
        if hint in joined:
            return "Income"
    for hint in expense_hints:
        if hint in joined:
            return "Expense"
    return "Expense"


def _coa_record_key(payload: dict[str, Any], fallback: str = "") -> str:
    ledger_name = str(
        _payload_find_value(
            payload,
            ["ledger_name", "Ledger name", "Ledger Name", "books_ledger_name", "Books Ledger Name", "TDS Ledger name"],
            "",
        )
        or ""
    ).strip()
    hierarchy = str(
        _payload_find_value(payload, ["hierarchy", "Hierarchy", "group_name", "Group Name", "parent_group", "Parent Group"], "")
        or ""
    ).strip()
    key_raw = f"{ledger_name} | {hierarchy}".strip()
    if not key_raw:
        key_raw = str(fallback or "").strip()
    return _truncate_record_key(key_raw, max_length=128)


def _coa_mapping_record_key(primary_group: Any) -> str:
    text = str(primary_group or "").strip()
    if not text:
        return ""
    return _truncate_record_key(f"COA-MAP|{text}", max_length=128)


def _normalize_coa_row_payload(payload: dict[str, Any]) -> dict[str, Any]:
    row = dict(payload or {})
    ledger_name = str(
        _payload_find_value(
            row,
            ["ledger_name", "Ledger name", "Ledger Name", "books_ledger_name", "Books Ledger Name", "TDS Ledger name"],
            "",
        )
        or ""
    ).strip()
    hierarchy = str(_payload_find_value(row, ["hierarchy", "Hierarchy", "group_name", "Group Name", "parent_group", "Parent Group"], "") or "").strip()
    pan = _normalize_pan(_payload_find_value(row, ["pan", "PAN", "party_pan", "Party PAN"], ""))
    gstin = str(_payload_find_value(row, ["gstin", "GSTIN", "party_gstin", "Party GSTIN"], "") or "").strip().upper()
    tan = str(_payload_find_value(row, ["tan", "TAN", "party_tan", "Party TAN"], "") or "").strip().upper()
    branch = str(
        _payload_find_value(
            row,
            ["branch", "Branch", "branch_name", "Branch Name", "branch name", "tally_branch", "Tally Branch"],
            "",
        )
        or ""
    ).strip()
    primary_group = str(
        _payload_find_value(row, ["primary_group", "Primary Group", "primary group", "primaryGroup"], "")
        or ""
    ).strip()
    secondary_group = str(
        _payload_find_value(row, ["secondary_group", "Secondary Group", "secondary group", "secondaryGroup"], "")
        or ""
    ).strip()
    if not primary_group:
        extracted_primary, extracted_secondary = _coa_extract_groups(hierarchy)
        primary_group = extracted_primary
        if not secondary_group:
            secondary_group = extracted_secondary
    elif not secondary_group:
        _, extracted_secondary = _coa_extract_groups(hierarchy)
        secondary_group = extracted_secondary
    category = _normalize_coa_category(
        _payload_find_value(row, ["category", "Category", "coa_category", "mapped_category"], "")
    )
    if not category:
        category = _coa_infer_category(ledger_name, hierarchy, primary_group, secondary_group)
    mapping_update = str(_payload_find_value(row, ["mapping_update", "update_mode", "update", "Update"], "auto") or "auto").strip().lower()
    if mapping_update not in {"auto", "manual"}:
        mapping_update = "auto"
    status = str(_payload_find_value(row, ["status", "Status"], "valid") or "valid").strip().lower()
    if status not in {"valid", "invalid"}:
        status = "valid"
    normalized = {
        **row,
        "ledger_name": ledger_name,
        "hierarchy": hierarchy,
        "pan": pan,
        "gstin": gstin,
        "tan": tan,
        "branch": branch,
        "Branch Name": branch,
        "primary_group": primary_group,
        "secondary_group": secondary_group,
        "category": category,
        "mapping_update": mapping_update,
        "status": status,
    }
    return normalized


_COA_COMPARE_FIELDS = ["branch", "ledger_name", "hierarchy", "pan", "gstin", "tan", "primary_group", "secondary_group", "category", "mapping_update", "status"]


def _coa_changed_fields(existing_payload: dict[str, Any], incoming_payload: dict[str, Any]) -> list[str]:
    existing = _normalize_coa_row_payload(existing_payload or {})
    incoming = _normalize_coa_row_payload(incoming_payload or {})
    changed: list[str] = []
    for field_name in _COA_COMPARE_FIELDS:
        if str(existing.get(field_name) or "") != str(incoming.get(field_name) or ""):
            changed.append(field_name)
    return changed


def _normalize_coa_mapping_payload(primary_group: Any, payload: dict[str, Any]) -> dict[str, Any]:
    source = dict(payload or {})
    primary = str(primary_group or source.get("primary_group") or "").strip()
    secondary = str(source.get("secondary_group") or "").strip()
    category = _normalize_coa_category(source.get("category"))
    if not category:
        category = _coa_infer_category("", "", primary, secondary)
    update_mode = str(source.get("mapping_update") or source.get("update_mode") or source.get("update") or "auto").strip().lower()
    if update_mode not in {"auto", "manual"}:
        update_mode = "auto"
    return {
        "primary_group": primary,
        "secondary_group": secondary,
        "category": category,
        "mapping_update": update_mode,
    }


def _extract_coa_branch(payload: dict[str, Any]) -> str:
    return str(
        _payload_find_value(
            payload,
            ["branch", "Branch", "branch_name", "Branch Name", "branch name", "tally_branch", "Tally Branch"],
            "",
        )
        or ""
    ).strip()


def _tds_payable_ledger_mapping_record_key(ledger_name: Any, hierarchy: Any = "", branch: Any = "") -> str:
    ledger = str(ledger_name or "").strip()
    if not ledger:
        return ""
    raw = f"{ledger} | {str(hierarchy or '').strip()} | {str(branch or '').strip()}"
    return _truncate_record_key(f"TDS-PAYABLE-MAP|{raw}", max_length=128)


def _normalize_ledger_mapping_category(value: Any) -> str:
    normalized = re.sub(r"[\s\-]+", "_", str(value or "").strip().lower())
    aliases = {
        "salary_expense": "salary",
        "salary_expense_ledger": "salary",
        "salary_payable_ledger": "salary_payable",
        "fixed_assets_ledger": "purchase_other_fixed_asset",
        "fixed_asset_ledger": "purchase_other_fixed_asset",
        "depreciation_ledger": "creditors_expense",
        "goods_purchase_ledger": "purchase_goods",
        "goods_purchase_ledgers": "purchase_goods",
        "goods_sales_ledger": "sale_goods",
        "goods_sales_ledgers": "sale_goods",
        "branch_control_ledger": "branch_control",
        "branch_control_ledgers": "branch_control",
        "investment_ledger": "investment",
        "investments_ledger": "investment",
        "investment_ledgers": "investment",
        "investments_ledgers": "investment",
        "shareholder_ledger": "shareholders",
        "shareholders_ledgers": "shareholders",
        "shareholders_ledger": "shareholders",
        "loan_ledger": "unsecured_loan",
        "loan_ledgers": "unsecured_loan",
        "tds_recievable": "tds_receivable",
        "cash_and_bank": "cash_bank",
        "debtor_goods": "debtors_goods",
        "debtors_good": "debtors_goods",
        "debtor_services": "debtors_services",
        "debtor_fixed_asset": "debtors_fixed_asset",
        "creditor_goods": "creditors_goods",
        "creditor_expense": "creditors_expense",
        "creditor_fixed_asset": "creditors_fixed_asset",
        "plant_and_machinery": "plant_machinery",
        "furninture": "furniture",
        "other_gst": "gst_output",
        "expense": "expenses",
        "expenses_ledger": "expenses",
    }
    canonical = aliases.get(normalized, normalized)
    allowed = {
        "unmapped",
        "tds_payable",
        "tds_receivable",
        "advance_tax",
        "gst_input",
        "gst_output",
        "gst_input_rcm",
        "gst_output_rcm",
        "cash_bank",
        "debtors_goods",
        "debtors_services",
        "debtors_fixed_asset",
        "creditors_goods",
        "creditors_expense",
        "creditors_fixed_asset",
        "salary_payable",
        "branch_control",
        "purchase_goods",
        "plant_machinery",
        "equipment",
        "building",
        "furniture",
        "land",
        "motor_vehicle",
        "purchase_other_fixed_asset",
        "sale_goods",
        "scrap_sale",
        "sale_other_fixed_asset",
        "salary",
        "expenses",
        "dividend",
        "investment",
        "shareholders",
        "salary_advance",
        "secured_loan",
        "unsecured_loan",
    }
    return canonical if canonical in allowed else ""


def _normalize_tds_payable_ledger_mapping_payload(payload: dict[str, Any]) -> dict[str, Any]:
    source = dict(payload or {})
    normalized_coa = _normalize_coa_row_payload(source)
    ledger_name = str(source.get("ledger_name") or normalized_coa.get("ledger_name") or "").strip()
    hierarchy = str(source.get("hierarchy") or normalized_coa.get("hierarchy") or "").strip()
    primary_group = str(source.get("primary_group") or normalized_coa.get("primary_group") or "").strip()
    secondary_group = str(source.get("secondary_group") or normalized_coa.get("secondary_group") or "").strip()
    branch = _extract_coa_branch(source)
    raw_flag = source.get("treat_as_tds_payable")
    if isinstance(raw_flag, str):
        treat_as_tds_payable = raw_flag.strip().lower() in {"yes", "y", "true", "1"}
    else:
        treat_as_tds_payable = bool(raw_flag)
    ledger_mapping_category = _normalize_ledger_mapping_category(source.get("ledger_mapping_category"))
    if not ledger_mapping_category:
        ledger_mapping_category = "tds_payable" if treat_as_tds_payable else "unmapped"
    treat_as_tds_payable = treat_as_tds_payable or ledger_mapping_category in {"tds_payable", "salary_payable"}
    mapping_update = str(
        source.get("mapping_update")
        or source.get("update_mode")
        or source.get("update")
        or ("manual" if (treat_as_tds_payable or ledger_mapping_category != "unmapped") else "auto")
    ).strip().lower()
    if mapping_update not in {"auto", "manual"}:
        mapping_update = "manual" if (treat_as_tds_payable or ledger_mapping_category != "unmapped") else "auto"
    return {
        "ledger_name": ledger_name,
        "hierarchy": hierarchy,
        "primary_group": primary_group,
        "secondary_group": secondary_group,
        "branch": branch,
        "ledger_mapping_category": ledger_mapping_category,
        "treat_as_tds_payable": treat_as_tds_payable,
        "mapping_update": mapping_update,
    }


def _ledger_voucher_mapping_record_key(branch: Any, voucher_type: Any, financial_year: Any = "") -> str:
    voucher = str(voucher_type or "").strip()
    if not voucher:
        return ""
    fy = _coerce_financial_year_label(financial_year)
    raw = f"{fy} | {str(branch or '').strip()} | {voucher}" if fy else f"{str(branch or '').strip()} | {voucher}"
    return _truncate_record_key(f"LEDGER-VOUCHER-MAP|{raw}", max_length=128)


def _normalize_ledger_voucher_mapping_payload(
    payload: dict[str, Any],
    selected_financial_year: str = "",
) -> dict[str, Any]:
    source = dict(payload or {})
    financial_year = _coerce_financial_year_label(
        source.get("financial_year")
        or source.get("fy")
        or source.get("Financial Year")
        or source.get("FY")
        or selected_financial_year
    )
    if not financial_year:
        financial_year = _coerce_financial_year_label(selected_financial_year)
    branch = str(
        _payload_find_value(
            source,
            ["branch", "Branch", "branch_name", "Branch Name", "branch name", "location"],
            "",
        )
        or ""
    ).strip()
    voucher_type = str(
        _payload_find_value(
            source,
            ["voucher_type", "Voucher type", "Vch Type", "vch type", "vch_typ", "voucher"],
            "",
        )
        or ""
    ).strip()
    raw_status = str(
        source.get("tds_computation_status")
        or source.get("status")
        or source.get("include_exclude")
        or source.get("tds_status")
        or "include"
    ).strip().lower()
    tds_computation_status = "exclude" if raw_status in {"exclude", "excluded", "no", "false", "0"} else "include"
    mapping_update = str(
        source.get("mapping_update")
        or source.get("update_mode")
        or source.get("update")
        or ("manual" if tds_computation_status == "exclude" else "auto")
    ).strip().lower()
    if mapping_update not in {"auto", "manual"}:
        mapping_update = "manual" if tds_computation_status == "exclude" else "auto"
    return {
        "financial_year": financial_year,
        "branch": branch,
        "voucher_type": voucher_type,
        "tds_computation_status": tds_computation_status,
        "mapping_update": mapping_update,
    }


def _ledger_voucher_defaults_cache_get(
    company_id: int,
    signature: tuple[int, int, str],
    financial_year: str = "",
) -> dict[str, dict[str, Any]] | None:
    now = datetime.utcnow()
    cache_key = (company_id, _coerce_financial_year_label(financial_year) or "ALL")
    with LEDGER_VOUCHER_DEFAULTS_CACHE_LOCK:
        expired_keys = [
            key
            for key, entry in LEDGER_VOUCHER_DEFAULTS_CACHE.items()
            if isinstance(entry.get("cached_at"), datetime)
            and (now - entry["cached_at"]).total_seconds() > LEDGER_VOUCHER_DEFAULTS_CACHE_TTL_SECONDS
        ]
        for key in expired_keys:
            LEDGER_VOUCHER_DEFAULTS_CACHE.pop(key, None)
        entry = LEDGER_VOUCHER_DEFAULTS_CACHE.get(cache_key)
        if not entry:
            return None
        cached_at = entry.get("cached_at")
        if not isinstance(cached_at, datetime):
            LEDGER_VOUCHER_DEFAULTS_CACHE.pop(cache_key, None)
            return None
        if (now - cached_at).total_seconds() > LEDGER_VOUCHER_DEFAULTS_CACHE_TTL_SECONDS:
            LEDGER_VOUCHER_DEFAULTS_CACHE.pop(cache_key, None)
            return None
        if tuple(entry.get("signature") or ()) != signature:
            LEDGER_VOUCHER_DEFAULTS_CACHE.pop(cache_key, None)
            return None
        data = entry.get("data")
        if not isinstance(data, dict):
            LEDGER_VOUCHER_DEFAULTS_CACHE.pop(cache_key, None)
            return None
        out: dict[str, dict[str, Any]] = {}
        for key, value in data.items():
            if isinstance(value, dict):
                out[str(key)] = dict(value)
        return out


def _ledger_voucher_defaults_cache_set(
    company_id: int,
    signature: tuple[int, int, str],
    data: dict[str, dict[str, Any]],
    financial_year: str = "",
) -> None:
    now = datetime.utcnow()
    cache_key = (company_id, _coerce_financial_year_label(financial_year) or "ALL")
    snapshot: dict[str, dict[str, Any]] = {}
    for key, value in data.items():
        if isinstance(value, dict):
            snapshot[str(key)] = dict(value)
    with LEDGER_VOUCHER_DEFAULTS_CACHE_LOCK:
        LEDGER_VOUCHER_DEFAULTS_CACHE[cache_key] = {
            "cached_at": now,
            "signature": signature,
            "data": snapshot,
        }
        overflow = len(LEDGER_VOUCHER_DEFAULTS_CACHE) - LEDGER_VOUCHER_DEFAULTS_CACHE_MAX_ENTRIES
        if overflow > 0:
            ordered_keys = sorted(
                LEDGER_VOUCHER_DEFAULTS_CACHE.items(),
                key=lambda item: item[1].get("cached_at") if isinstance(item[1].get("cached_at"), datetime) else datetime.min,
            )
            for key, _ in ordered_keys[:overflow]:
                LEDGER_VOUCHER_DEFAULTS_CACHE.pop(key, None)


def _derive_ledger_voucher_mapping_defaults(
    db: Session,
    company_id: int,
    financial_year: str = "",
) -> dict[str, dict[str, Any]]:
    selected_fy = _coerce_financial_year_label(financial_year)
    signature = _record_type_signature(db, company_id, "ledger_entry")
    cached = _ledger_voucher_defaults_cache_get(company_id, signature, selected_fy)
    if cached is not None:
        return cached
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == "ledger_entry",
            TdsRecord.status != "deleted",
        )
        .all()
    )
    derived: dict[str, dict[str, Any]] = {}
    for record_key, payload in rows:
        source = dict(payload or {})
        fallback_key = str(record_key or "").strip()
        _, identity = _resolve_ledger_record_key(source, fallback=fallback_key)
        row_fy = _resolve_payload_financial_year(source)
        if selected_fy and row_fy != selected_fy:
            continue
        branch = str(identity.get("branch") or "").strip()
        voucher_type = str(identity.get("voucher_type") or "").strip()
        if not voucher_type:
            continue
        derived_key = _ledger_voucher_mapping_record_key(branch, voucher_type, row_fy or selected_fy)
        if not derived_key:
            continue
        canonical_key = _normalize_key(derived_key)
        if canonical_key in derived:
            derived[canonical_key]["row_count"] = int(derived[canonical_key].get("row_count") or 0) + 1
            continue
        derived[canonical_key] = {
            "record_key": derived_key,
            "financial_year": row_fy or selected_fy or "",
            "branch": branch,
            "voucher_type": voucher_type,
            "tds_computation_status": "include",
            "mapping_update": "auto",
            "row_count": 1,
        }
    _ledger_voucher_defaults_cache_set(company_id, signature, derived, selected_fy)
    return derived


def _is_valid_ddmmyyyy_or_dash(value: Any) -> bool:
    raw = str(value or "").strip()
    if not raw:
        return False
    for fmt in ("%d-%m-%Y", "%Y-%m-%d", "%d%m%Y"):
        try:
            datetime.strptime(raw, fmt)
            return True
        except ValueError:
            continue
    return False


def _validate_traces(
    db: Session,
    company_id: int,
    rows: list[dict[str, Any]],
    structured_data: dict[str, Any] | None = None,
    upload_id: str = "",
) -> dict[str, Any]:
    allowed_sections = {r.record_key for r in _list_records(db, company_id, "applicability_master")}
    existing_keys = {r.record_key for r in _list_records(db, company_id, "traces")}
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = list((structured_data or {}).get("warnings") or [])
    seen: set[str] = set()

    for index, row in enumerate(rows, start=2):
        payload = {str(k).strip(): v for k, v in row.items()}
        pan = str(payload.get("pan") or payload.get("deductee_pan") or "").strip().upper()
        section = str(payload.get("section") or payload.get("section_code") or "").strip()
        deduction = _safe_float(payload.get("deduction_amount") or payload.get("amount"))
        challan = str(payload.get("challan_no") or payload.get("voucher_no") or "").strip()
        record_key = str(payload.get("id") or challan or f"TRACES-{index}")
        dup_hash = _row_hash([record_key, pan, section, deduction])
        row_errors: list[tuple[str, str]] = []

        if not pan:
            row_errors.append(("MISSING_PAN", "PAN is required for PAN-wise mapping"))
        elif not PAN_REGEX.match(pan):
            row_errors.append(("INVALID_PAN", "PAN format is invalid"))
        if not section or (allowed_sections and section not in allowed_sections):
            row_errors.append(("INVALID_SECTION", "Section code is invalid"))
        bsr_code = str(payload.get("bsr_code") or "").strip()
        serial = str(payload.get("challan_serial_no") or "").strip()
        if bsr_code and len(re.sub(r"[^0-9]", "", bsr_code)) != 7:
            row_errors.append(("INVALID_BSR_CODE", "BSR code must be 7 digits"))
        if serial and not re.fullmatch(r"\d+", serial):
            row_errors.append(("INVALID_CHALLAN_SERIAL", "Challan serial must be numeric"))
        if payload.get("transaction_date") and not _is_valid_ddmmyyyy_or_dash(payload.get("transaction_date")):
            row_errors.append(("INVALID_TRANSACTION_DATE", "Transaction date is invalid"))
        if payload.get("booking_date") and not _is_valid_ddmmyyyy_or_dash(payload.get("booking_date")):
            row_errors.append(("INVALID_BOOKING_DATE", "Booking date is invalid"))
        traces_tds = _safe_float(payload.get("traces_tds"), deduction)
        if traces_tds > deduction and deduction > 0:
            warnings.append({"row_number": index, "message": "TDS amount is greater than deduction amount"})
        if dup_hash in seen or record_key in existing_keys:
            row_errors.append(("DUPLICATE", "Duplicate TRACES row detected"))
        seen.add(dup_hash)

        normalized = {
            **payload,
            "record_key": record_key,
            "pan": pan,
            "section": section,
            "deduction_amount": deduction,
            "challan_no": challan,
            "traces_tds": traces_tds,
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)
        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})

    summary = dict((structured_data or {}).get("summary") or {})
    if not summary:
        summary = {
            "total_challans": len({str(x.get("challan_no") or "").strip() for x in preview if str(x.get("challan_no") or "").strip()}),
            "total_deductees": len(preview),
            "total_tax_amount": round(sum(_safe_float(x.get("traces_tds"), _safe_float(x.get("total_tax_deducted"))) for x in preview), 2),
        }
    return {
        "preview_rows": preview,
        "structured_data": structured_data or {
            "file_header": {},
            "batch_header": {},
            "challans": [],
            "summary": summary,
            "warnings": warnings,
        },
        "summary": summary,
        "errors": errors,
        "warnings": warnings,
        "upload_id": upload_id,
    }


def _structured_from_rows(rows: list[dict[str, Any]]) -> dict[str, Any]:
    challan_map: dict[str, dict[str, Any]] = {}
    for row in rows:
        challan_no = str(row.get("challan_no") or "UNMAPPED")
        if challan_no not in challan_map:
            challan_map[challan_no] = {
                "challan_details": {
                    "challan_no": challan_no,
                    "booking_date": row.get("booking_date"),
                    "batch_tan": row.get("batch_tan"),
                    "deductor_name": row.get("deductor_name"),
                    "bsr_code": row.get("bsr_code"),
                    "challan_serial_no": row.get("challan_serial_no"),
                },
                "deductees": [],
            }
        challan_map[challan_no]["deductees"].append(
            {
                "deductee_name": row.get("deductee_name"),
                "pan": row.get("pan"),
                "section": row.get("section"),
                "transaction_date": row.get("transaction_date"),
                "deduction_amount": row.get("deduction_amount"),
                "traces_tds": row.get("traces_tds"),
            }
        )
    flattened = [dict(r) for r in rows]
    return {
        "file_header": {},
        "batch_header": {"tan": (flattened[0].get("batch_tan") if flattened else "")},
        "challans": list(challan_map.values()),
        "summary": {
            "total_challans": len(challan_map),
            "total_deductees": len(flattened),
            "total_tax": round(sum(_safe_float(x.get("traces_tds")) for x in flattened), 2),
        },
        "warnings": [],
    }


def _persist_traces_data(
    db: Session,
    client_id: int,
    structured_data: dict[str, Any],
    summary: dict[str, Any],
    meta: dict[str, Any],
) -> ComplianceTracesFile:
    tan = str(meta.get("tan") or (structured_data.get("batch_header") or {}).get("tan") or "").upper()
    fy = str(meta.get("fy") or meta.get("financial_year") or "")
    ay = str(meta.get("ay") or meta.get("assessment_year") or "")
    quarter = str(meta.get("quarter") or "")
    return_type = str(meta.get("return_type") or "")
    row = ComplianceTracesFile(
        client_id=client_id,
        tan=tan,
        financial_year=fy,
        assessment_year=ay,
        quarter=quarter,
        return_type=return_type,
        raw_json=structured_data or {},
        summary_json=summary or {},
    )
    db.add(row)
    db.flush()

    flattened = _flatten_traces(structured_data or {})
    if flattened:
        db.bulk_save_objects(
            [
                ComplianceTracesDeductee(
                    traces_file_id=row.id,
                    client_id=client_id,
                    tan=tan,
                    financial_year=fy,
                    quarter=quarter,
                    return_type=return_type,
                    challan_no=str(item.get("challan_no") or ""),
                    pan=str(item.get("pan") or ""),
                    deductee_name=str(item.get("deductee_name") or ""),
                    section=str(item.get("section") or ""),
                    booking_date=str(item.get("booking_date") or ""),
                    transaction_date=str(item.get("transaction_date") or ""),
                    deduction_amount=_safe_float(item.get("deduction_amount")),
                    traces_tds=_safe_float(item.get("traces_tds")),
                    payload_json=item,
                )
                for item in flattened
            ]
        )
    return row


def _escape_pdf_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _build_simple_pdf(lines: list[str]) -> bytes:
    # Minimal single-page PDF with Courier text lines.
    y = 780
    content_parts = ["BT /F1 9 Tf 40 800 Td"]
    for line in lines[:120]:
        safe = _escape_pdf_text(str(line))
        content_parts.append(f"0 -12 Td ({safe}) Tj")
        y -= 12
        if y < 40:
            break
    content_parts.append("ET")
    content = "\n".join(content_parts).encode("latin-1", errors="ignore")

    objects: list[bytes] = []
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
    objects.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
    objects.append(f"<< /Length {len(content)} >>\nstream\n".encode("latin-1") + content + b"\nendstream")

    pdf = b"%PDF-1.4\n"
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += f"{i} 0 obj\n".encode("latin-1") + obj + b"\nendobj\n"

    xref_pos = len(pdf)
    pdf += f"xref\n0 {len(objects)+1}\n".encode("latin-1")
    pdf += b"0000000000 65535 f \n"
    for off in offsets[1:]:
        pdf += f"{off:010d} 00000 n \n".encode("latin-1")
    pdf += f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    return pdf


@router.get("/ingestion/{ingestion_type}/template")
def download_ingestion_template(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    _: LocalAuthUser = Depends(get_current_user)
) -> StreamingResponse:
    wb = Workbook()
    ws = wb.active
    ws.title = "Template"

    if ingestion_type == "transactions":
        headers = [
            "Accounting date",
            "Vch typ",
            "vch no",
            "Invoice date",
            "Invoice no",
            "Party name",
            "Party PAN",
            "Party TAN",
            "Party A/cs Classification",
            "Party - Head Classification",
            "Books Ledger Name",
            "Expense A/cs Classification",
            "Expense - Head Classification",
            "taxable value",
            "gst amount",
            "other",
            "Total invoice amount",
            "TDS Deducted Date",
            "TDS Payable amount",
            "TDS Receivable amount",
            "narration",
        ]
    elif ingestion_type == "tds_working":
        headers = [
            "Deductee name",
            "PAN",
            "Section No",
            "Accounted Date",
            "Voucher Ref no",
            "Expense Head",
            "Invoice date",
            "Invoice number",
            "Taxable amount",
            "GST",
            "Others",
            "Total Invoice value",
            "TDS Rate",
            "TDS Deducted Date",
            "TDS Amount",
            "Quarter",
            "FY (FILING)",
        ]
    elif ingestion_type == "ledger":
        headers = [
            "Branch",
            "Accounting date",
            "Ledger name",
            "Against Ledger",
            "Voucher type",
            "Voucher Number",
            "Ref Type",
            "Ref No",
            "Narration",
            "Debit Amount",
            "Credit Amount",
        ]
    elif ingestion_type == "chart_of_accounts":
        headers = ["Branch Name", "Ledger name", "Hierarchy", "PAN", "GSTIN", "TAN"]
    else:  # traces
        headers = ["pan", "section", "deduction_amount", "challan_no", "booking_date", "traces_tds"]

    ws.append(headers)

    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)

    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=tds_{ingestion_type}_template.xlsx"}
    )


@router.get("/landing")
def landing(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    tx = _list_records(db, cid, "transaction")
    challans = _list_records(db, cid, "challan")
    adjustments = _list_records(db, cid, "adjustment")

    books_total = 0.0
    calc_total = 0.0
    approved_total = 0.0
    flagged = 0
    for row in tx:
        p = row.payload or {}
        books_total += _safe_float(p.get("books_tds"))
        calc_total += _safe_float(p.get("calculated_tds"))
        approved_total += _safe_float(p.get("approved_tds"))
        if bool(p.get("variance_flag", False)):
            flagged += 1

    challan_remaining = 0.0
    for row in challans:
        p = row.payload or {}
        challan_remaining += _safe_float(p.get("amount_paid", p.get("amount", 0))) - _safe_float(p.get("amount_utilized"))

    return {
        "kpis": {
            "books_total": round(books_total, 2),
            "calculated_total": round(calc_total, 2),
            "approved_total": round(approved_total, 2),
            "challan_remaining": round(challan_remaining, 2),
            "transactions": len(tx),
            "flagged": flagged,
            "adjustments": len(adjustments),
        },
        "submodule_status": {
            "ingestion": "ready" if tx else "pending",
            "masters": "ready" if _list_records(db, cid, "vendor_master") else "pending",
            "computation": "ready" if any("calculated_tds" in (x.payload or {}) for x in tx) else "pending",
            "approval": "ready" if any(x.approved for x in tx) else "pending",
        },
    }


@router.get("/bootstrap")
def bootstrap(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    buckets = {
        "vendors": _list_records(db, cid, "vendor_master"),
        "deductees": _list_records(db, cid, "deductee_master"),
        "applicability": _list_records(db, cid, "applicability_master"),
        "lower_deductions": _list_records(db, cid, "lower_deduction_master"),
        "exclusions": _list_records(db, cid, "exclusion_master"),
        "no_deductions": _list_records(db, cid, "no_deduction_master"),
        "special_cases": _list_records(db, cid, "special_case"),
        "transactions": _list_records(db, cid, "transaction"),
        "challans": _list_records(db, cid, "challan"),
        "ledger_entries": _list_records(db, cid, "ledger_entry"),
        "adjustments": _list_records(db, cid, "adjustment"),
    }
    return {key: [_serialize_record(row) for row in value] for key, value in buckets.items()}


def _run_validate_ingestion_job(
    *,
    job_id: str,
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    company_id: int,
    actor: str,
    file_name: str,
    raw: bytes,
    branch_name: str | None,
) -> None:
    db = SessionLocal()
    upload_id = f"{ingestion_type}-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"
    try:
        _update_validation_job(
            job_id,
            status="processing",
            stage="parsing",
            progress_percent=5,
            message="Parsing uploaded file...",
        )

        result: dict[str, Any]
        if ingestion_type in {"transactions", "tds_working"}:
            rows = _parse_file_rows(file_name or "upload.csv", raw, ingestion_type=ingestion_type)
            _update_validation_job(
                job_id,
                stage="validating",
                progress_percent=20,
                message=f"Validating {len(rows)} rows...",
                processed_rows=0,
                total_rows=len(rows),
            )
            result = _validate_transactions(db, company_id, rows)
        elif ingestion_type == "ledger":
            rows = _parse_file_rows(
                file_name or "upload.csv",
                raw,
                ingestion_type=ingestion_type,
                branch_name=branch_name,
            )
            total_rows = max(1, len(rows))
            progress_state = {"last_percent": -1}

            def _ledger_progress(processed_rows: int, cb_total_rows: int, message: str) -> None:
                safe_total = max(1, cb_total_rows)
                safe_processed = max(0, min(processed_rows, safe_total))
                percent = 20 + int(round((safe_processed / safe_total) * 75))
                percent = max(20, min(95, percent))
                if percent == progress_state["last_percent"] and safe_processed < safe_total:
                    return
                progress_state["last_percent"] = percent
                _update_validation_job(
                    job_id,
                    stage="validating",
                    progress_percent=percent,
                    message=message or f"Validating rows... {safe_processed}/{cb_total_rows}",
                    processed_rows=safe_processed,
                    total_rows=cb_total_rows,
                )

            _update_validation_job(
                job_id,
                stage="validating",
                progress_percent=20,
                message=f"Validating {len(rows)} rows...",
                processed_rows=0,
                total_rows=len(rows),
            )
            result = _validate_ledger(db, company_id, rows, progress_callback=_ledger_progress)
            _update_validation_job(
                job_id,
                stage="validating",
                progress_percent=95,
                message="Finalizing validation output...",
                processed_rows=total_rows,
                total_rows=total_rows,
            )
        elif ingestion_type == "chart_of_accounts":
            rows = _parse_file_rows(file_name or "upload.csv", raw, ingestion_type=ingestion_type, branch_name=branch_name)
            _update_validation_job(
                job_id,
                stage="validating",
                progress_percent=20,
                message=f"Validating {len(rows)} rows...",
                processed_rows=0,
                total_rows=len(rows),
            )
            result = _validate_chart_of_accounts(rows, default_branch=str(branch_name or "").strip())
        else:
            rows, structured = _parse_traces_payload(file_name or "upload.tds", raw)
            _update_validation_job(
                job_id,
                stage="validating",
                progress_percent=20,
                message=f"Validating {len(rows)} rows...",
                processed_rows=0,
                total_rows=len(rows),
            )
            result = _validate_traces(db, company_id, rows, structured_data=structured, upload_id=upload_id)

        summary = {
            "total_rows": len(result["preview_rows"]),
            "valid_rows": sum(1 for x in result["preview_rows"] if x.get("status") == "valid"),
            "invalid_rows": sum(1 for x in result["preview_rows"] if x.get("status") == "invalid"),
            "error_count": len(result["errors"]),
        }
        _log_upload(db, company_id, upload_id, ingestion_type, file_name or "unknown", "validated", summary)
        _replace_error_logs(db, company_id, upload_id, ingestion_type, result["errors"])
        _log_audit_event(
            db,
            company_id,
            event_type="upload_validated",
            actor=actor,
            module="ingestion",
            entity_type="upload",
            entity_key=upload_id,
            status="validated",
            details={"ingestion_type": ingestion_type, "file_name": file_name or "unknown", **summary},
        )
        db.commit()

        response_payload = {
            "upload_id": upload_id,
            "ingestion_type": ingestion_type,
            "file_name": file_name,
            **summary,
            "preview_rows": result["preview_rows"],
            "errors": result["errors"],
            "structured_data": result.get("structured_data", {}),
            "summary": result.get("summary", summary),
            "warnings": result.get("warnings", []),
            "duplicates": result.get("duplicates", []),
            "ignored_rows": result.get("ignored_rows", []),
        }
        _update_validation_job(
            job_id,
            status="completed",
            stage="completed",
            progress_percent=100,
            message="Validation completed.",
            processed_rows=summary["total_rows"],
            total_rows=summary["total_rows"],
            result=response_payload,
            error="",
        )
    except Exception as exc:
        db.rollback()
        logger.exception("Validation job failed. job_id=%s ingestion_type=%s", job_id, ingestion_type)
        _update_validation_job(
            job_id,
            status="failed",
            stage="failed",
            progress_percent=100,
            message="Validation failed.",
            error=str(exc),
        )
    finally:
        db.close()


@router.post("/ingestion/{ingestion_type}/validate/start")
async def start_validate_ingestion_file(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    company_id: int,
    file: UploadFile = File(...),
    branch_name: str | None = Form(None),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    raw = await file.read()
    file_name = file.filename or "upload.csv"
    job_id = f"VAL-{uuid4().hex[:20]}"
    _create_validation_job(job_id, cid, ingestion_type, file_name)
    _update_validation_job(
        job_id,
        status="queued",
        stage="queued",
        progress_percent=1,
        message="Validation job queued.",
    )
    thread = threading.Thread(
        target=_run_validate_ingestion_job,
        kwargs={
            "job_id": job_id,
            "ingestion_type": ingestion_type,
            "company_id": cid,
            "actor": actor,
            "file_name": file_name,
            "raw": raw,
            "branch_name": branch_name,
        },
        daemon=True,
        name=f"tds-validate-{job_id}",
    )
    thread.start()
    return {"job_id": job_id, "status": "queued", "progress_percent": 1}


@router.get("/ingestion/{ingestion_type}/validate/status")
def get_validate_ingestion_status(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    job_id: str,
    company_id: int,
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    payload = _get_validation_job(job_id)
    if not payload:
        raise HTTPException(status_code=404, detail="Validation job not found.")
    if int(payload.get("company_id") or 0) != cid:
        raise HTTPException(status_code=404, detail="Validation job not found.")
    if str(payload.get("ingestion_type") or "").strip() != ingestion_type:
        raise HTTPException(status_code=404, detail="Validation job not found.")
    include_result = str(payload.get("status") or "") == "completed"
    return _serialize_validation_job(payload, include_result=include_result)


@router.get("/ingestion/{ingestion_type}/validate/rows")
def get_validate_ingestion_rows(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    job_id: str,
    company_id: int,
    page: int = 1,
    page_size: int = 200,
    q: str = "",
    sort_by: str = "",
    sort_dir: Literal["asc", "desc"] = "asc",
    filters: str = "",
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _validation_rows_from_job_or_404(
        company_id=cid,
        ingestion_type=ingestion_type,
        validation_job_id=job_id,
    )
    parsed_filters = _parse_preview_filters(filters)
    paged = _filter_and_page_validation_rows(
        rows,
        search=q,
        filters=parsed_filters,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )
    return {
        "job_id": job_id,
        "ingestion_type": ingestion_type,
        **paged,
    }


@router.post("/ingestion/{ingestion_type}/validate")
async def validate_ingestion_file(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    company_id: int,
    file: UploadFile = File(...),
    branch_name: str | None = Form(None),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    raw = await file.read()
    upload_id = f"{ingestion_type}-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"

    if ingestion_type in {"transactions", "tds_working"}:
        rows = _parse_file_rows(file.filename or "upload.csv", raw, ingestion_type=ingestion_type)
        result = _validate_transactions(db, cid, rows)
    elif ingestion_type == "ledger":
        rows = _parse_file_rows(
            file.filename or "upload.csv",
            raw,
            ingestion_type=ingestion_type,
            branch_name=branch_name,
        )
        result = _validate_ledger(db, cid, rows)
    elif ingestion_type == "chart_of_accounts":
        rows = _parse_file_rows(file.filename or "upload.csv", raw, ingestion_type=ingestion_type, branch_name=branch_name)
        result = _validate_chart_of_accounts(rows, default_branch=str(branch_name or "").strip())
    else:
        rows, structured = _parse_traces_payload(file.filename or "upload.tds", raw)
        result = _validate_traces(db, cid, rows, structured_data=structured, upload_id=upload_id)

    summary = {
        "total_rows": len(result["preview_rows"]),
        "valid_rows": sum(1 for x in result["preview_rows"] if x.get("status") == "valid"),
        "invalid_rows": sum(1 for x in result["preview_rows"] if x.get("status") == "invalid"),
        "error_count": len(result["errors"]),
    }
    _log_upload(db, cid, upload_id, ingestion_type, file.filename or "unknown", "validated", summary)
    _replace_error_logs(db, cid, upload_id, ingestion_type, result["errors"])
    _log_audit_event(
        db,
        cid,
        event_type="upload_validated",
        actor=actor,
        module="ingestion",
        entity_type="upload",
        entity_key=upload_id,
        status="validated",
        details={"ingestion_type": ingestion_type, "file_name": file.filename or "unknown", **summary},
    )
    db.commit()

    return {
        "upload_id": upload_id,
        "ingestion_type": ingestion_type,
        "file_name": file.filename,
        **summary,
        "preview_rows": result["preview_rows"],
        "errors": result["errors"],
        "structured_data": result.get("structured_data", {}),
        "summary": result.get("summary", summary),
        "warnings": result.get("warnings", []),
        "duplicates": result.get("duplicates", []),
        "ignored_rows": result.get("ignored_rows", []),
    }


@router.post("/ingestion/traces/parse")
async def parse_traces_upload(
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    raw = await file.read()
    rows, structured = _parse_traces_payload(file.filename or "upload.tds", raw)
    result = _validate_traces(db, cid, rows, structured_data=structured)
    summary = result.get("summary") or {}
    summary_out = {
        "challan_count": int(summary.get("total_challans") or 0),
        "deductee_count": int(summary.get("total_deductees") or 0),
        "total_tax": _safe_float(summary.get("total_tax_amount"), _safe_float(summary.get("total_tax"))),
        **summary,
    }
    return {
        "file_name": file.filename,
        "summary": summary_out,
        "structured_data": result.get("structured_data", structured),
        "warnings": result.get("warnings", []),
        "preview_rows": result["preview_rows"],
        "errors": result["errors"],
        "export_rows": result["preview_rows"],
    }


@router.post("/ingestion/traces/export/xlsx")
async def export_traces_xlsx(
    company_id: int,
    file: UploadFile = File(...),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _company_scope(company_id)
    raw = await file.read()
    rows, structured = _parse_traces_payload(file.filename or "upload.tds", raw)
    deductor_rows, challan_rows, deduction_rows = _traces_sections_from_structured(structured or {})
    if not deduction_rows and rows:
        deduction_rows = [dict(item) for item in rows if isinstance(item, dict)]
    wb = _build_traces_export_workbook(deductor_rows, challan_rows, deduction_rows)
    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    out_name = (file.filename or "traces_upload").rsplit(".", 1)[0] + ".xlsx"
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={out_name}"},
    )


@router.post("/ingestion/traces/export/csv")
async def export_traces_csv(
    company_id: int,
    file: UploadFile = File(...),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _company_scope(company_id)
    raw = await file.read()
    rows, _structured = _parse_traces_payload(file.filename or "upload.tds", raw)
    headers = [
        "batch_tan",
        "deductor_name",
        "challan_no",
        "booking_date",
        "deductee_name",
        "pan",
        "section",
        "transaction_date",
        "deduction_amount",
        "traces_tds",
    ]
    stream = StringIO()
    csv = csv_writer(stream)
    csv.writerow(headers)
    for row in rows:
        csv.writerow([row.get(x, "") for x in headers])
    payload = BytesIO(stream.getvalue().encode("utf-8"))
    payload.seek(0)
    out_name = (file.filename or "traces_upload").rsplit(".", 1)[0] + ".csv"
    return StreamingResponse(
        payload,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={out_name}"},
    )


@router.post("/traces/save")
def save_parsed_traces(
    company_id: int,
    req: TracesSaveRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    structured = req.structured_data or {}
    summary = req.summary or ((structured.get("summary") or {}) if structured else {})
    tan = str((req.meta or {}).get("tan") or (structured.get("batch_header") or {}).get("tan") or "").upper()
    fy = str((req.meta or {}).get("fy") or (req.meta or {}).get("financial_year") or "")
    ay = str((req.meta or {}).get("ay") or (req.meta or {}).get("assessment_year") or "")
    quarter = str((req.meta or {}).get("quarter") or "")
    return_type = str((req.meta or {}).get("return_type") or "")

    existing = (
        db.query(ComplianceTracesFile)
        .filter(
            ComplianceTracesFile.client_id == cid,
            ComplianceTracesFile.tan == tan,
            ComplianceTracesFile.financial_year == fy,
            ComplianceTracesFile.assessment_year == ay,
            ComplianceTracesFile.quarter == quarter,
            ComplianceTracesFile.return_type == return_type,
        )
        .order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc())
        .all()
    )

    if existing and req.mode == "prompt":
        return {
            "detail": "Existing data found for selected entity/FY/AY/Quarter/Return Type",
            "conflict": True,
            "existing_count": len(existing),
            "actions": ["overwrite", "append"],
        }

    if existing and req.mode == "overwrite":
        existing_ids = [x.id for x in existing]
        db.query(ComplianceTracesDeductee).filter(
            ComplianceTracesDeductee.client_id == cid,
            ComplianceTracesDeductee.traces_file_id.in_(existing_ids),
        ).delete(synchronize_session=False)
        db.query(ComplianceTracesFile).filter(
            ComplianceTracesFile.client_id == cid,
            ComplianceTracesFile.id.in_(existing_ids),
        ).delete(synchronize_session=False)
        db.flush()

    row = _persist_traces_data(
        db,
        cid,
        structured,
        summary,
        {
            "tan": tan,
            "financial_year": fy,
            "assessment_year": ay,
            "quarter": quarter,
            "return_type": return_type,
        },
    )
    db.commit()
    return {"detail": "TRACES saved", "id": row.id, "summary": row.summary_json, "conflict": False}


@router.get("/traces/saved/latest")
def get_latest_saved_traces(
    company_id: int,
    fy: str = "",
    ay: str = "",
    quarter: str = "",
    type: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    q = db.query(ComplianceTracesFile).filter(ComplianceTracesFile.client_id == cid)
    if fy:
        q = q.filter(ComplianceTracesFile.financial_year == fy)
    if ay:
        q = q.filter(ComplianceTracesFile.assessment_year == ay)
    if quarter:
        q = q.filter(ComplianceTracesFile.quarter == quarter)
    if type:
        q = q.filter(ComplianceTracesFile.return_type == type)
    rows_found = q.order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc()).all()
    if not rows_found:
        return {"found": False, "structured_data": {}, "summary": {}, "rows": []}
    file_ids = [x.id for x in rows_found]
    deductees = db.query(ComplianceTracesDeductee).filter(
        ComplianceTracesDeductee.client_id == cid,
        ComplianceTracesDeductee.traces_file_id.in_(file_ids),
    ).order_by(ComplianceTracesDeductee.id.asc()).all()
    newest = rows_found[0]
    merged_challans: list[dict[str, Any]] = []
    for file_row in rows_found:
        raw = file_row.raw_json or {}
        ch = raw.get("challans") or []
        if isinstance(ch, list):
            for item in ch:
                c = dict(item or {})
                c["financial_year"] = file_row.financial_year or ""
                c["assessment_year"] = file_row.assessment_year or ""
                c["quarter"] = file_row.quarter or ""
                c["return_type"] = file_row.return_type or ""
                if isinstance(c.get("deductees"), list):
                    tagged_deductees = []
                    for d in c.get("deductees") or []:
                        dd = dict(d or {})
                        dd["financial_year"] = file_row.financial_year or ""
                        dd["assessment_year"] = file_row.assessment_year or ""
                        dd["quarter"] = file_row.quarter or ""
                        dd["return_type"] = file_row.return_type or ""
                        tagged_deductees.append(dd)
                    c["deductees"] = tagged_deductees
                merged_challans.append(c)
    total_challans = sum(int((x.summary_json or {}).get("total_challans") or 0) for x in rows_found)
    total_deductees = len(deductees)
    total_tax_amount = round(sum(_safe_float((x.payload_json or {}).get("total_tax_deducted"), _safe_float((x.payload_json or {}).get("tds_amount"))) for x in deductees), 2)
    return {
        "found": True,
        "id": newest.id,
        "structured_data": {
            "file_header": (newest.raw_json or {}).get("file_header", {}),
            "batch_header": (newest.raw_json or {}).get("batch_header", {}),
            "challans": merged_challans,
            "summary": {"total_challans": total_challans, "total_deductees": total_deductees, "total_tax_amount": total_tax_amount},
            "warnings": [],
        },
        "summary": {"total_challans": total_challans, "total_deductees": total_deductees, "total_tax_amount": total_tax_amount},
        "meta": {
            "tan": newest.tan,
            "fy": newest.financial_year,
            "ay": newest.assessment_year,
            "quarter": newest.quarter,
            "return_type": newest.return_type,
            "created_at": newest.created_at.isoformat() if newest.created_at else None,
            "file_count": len(rows_found),
        },
        "rows": [x.payload_json or {} for x in deductees],
    }


@router.get("/traces/saved/options")
def get_saved_traces_options(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = (
        db.query(ComplianceTracesFile)
        .filter(ComplianceTracesFile.client_id == cid)
        .order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc())
        .all()
    )
    fy = sorted({str(r.financial_year or "").strip() for r in rows if str(r.financial_year or "").strip()})
    ay = sorted({str(r.assessment_year or "").strip() for r in rows if str(r.assessment_year or "").strip()})
    quarter = sorted({str(r.quarter or "").strip() for r in rows if str(r.quarter or "").strip()})
    return_type = sorted({str(r.return_type or "").strip() for r in rows if str(r.return_type or "").strip()})
    return {"fy": fy, "ay": ay, "quarter": quarter, "return_type": return_type}


@router.post("/traces/export")
def export_saved_traces(
    company_id: int,
    req: TracesExportRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = _company_scope(company_id)
    structured = req.structured_data
    deductor_rows: list[dict[str, Any]] = []
    challan_rows: list[dict[str, Any]] = []
    deduction_rows: list[dict[str, Any]] = []
    if not structured:
        q = db.query(ComplianceTracesFile).filter(ComplianceTracesFile.client_id == cid)
        if req.fy:
            q = q.filter(ComplianceTracesFile.financial_year == req.fy)
        if req.ay:
            q = q.filter(ComplianceTracesFile.assessment_year == req.ay)
        if req.quarter:
            q = q.filter(ComplianceTracesFile.quarter == req.quarter)
        if req.return_type:
            q = q.filter(ComplianceTracesFile.return_type == req.return_type)
        files = q.order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc()).all()
        if not files:
            raise HTTPException(status_code=404, detail="No saved TRACES data found for selected filters")
        file_ids = [x.id for x in files]
        dd_rows = db.query(ComplianceTracesDeductee).filter(
            ComplianceTracesDeductee.client_id == cid,
            ComplianceTracesDeductee.traces_file_id.in_(file_ids),
        ).order_by(ComplianceTracesDeductee.id.asc()).all()
        rows = [x.payload_json or {} for x in dd_rows]
        deductor_rows, challan_rows, deduction_rows = _traces_sections_from_files(files)
        structured = files[0].raw_json or {}
    else:
        rows = _flatten_traces(structured or {})
        deductor_rows, challan_rows, deduction_rows = _traces_sections_from_structured(structured or {})
    if not deduction_rows and rows:
        deduction_rows = [dict(item) for item in rows if isinstance(item, dict)]
    headers = [
        "batch_tan",
        "deductor_name",
        "challan_no",
        "booking_date",
        "deductee_name",
        "pan",
        "section",
        "transaction_date",
        "deduction_amount",
        "traces_tds",
    ]
    if req.format == "csv":
        stream = StringIO()
        csv = csv_writer(stream)
        csv.writerow(headers)
        for row in rows:
            csv.writerow([row.get(x, "") for x in headers])
        payload = BytesIO(stream.getvalue().encode("utf-8"))
        payload.seek(0)
        return StreamingResponse(payload, media_type="text/csv", headers={"Content-Disposition": "attachment; filename=traces_export.csv"})
    if req.format == "pdf":
        text_lines = [
            "TRACES Summary",
            f"Rows: {len(rows)}",
            "",
            "Columns: batch_tan, deductor_name, challan_no, booking_date, deductee_name, pan, section, transaction_date, deduction_amount, traces_tds",
            "",
        ]
        for r in rows[:2000]:
            text_lines.append(
                f"{r.get('batch_tan','')} | {r.get('deductor_name','')} | {r.get('challan_no','')} | {r.get('booking_date','')} | {r.get('deductee_name','')} | {r.get('pan','')} | {r.get('section','')} | {r.get('transaction_date','')} | {r.get('deduction_amount','')} | {r.get('traces_tds','')}"
            )
        content = _build_simple_pdf(text_lines)
        return StreamingResponse(BytesIO(content), media_type="application/pdf", headers={"Content-Disposition": "attachment; filename=traces_export.pdf"})
    wb = _build_traces_export_workbook(deductor_rows, challan_rows, deduction_rows)
    out = BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(
        out,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=traces_export.xlsx"},
    )


@router.delete("/traces/saved")
def delete_saved_traces(
    company_id: int,
    fy: str = "",
    ay: str = "",
    quarter: str = "",
    return_type: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    q = db.query(ComplianceTracesFile).filter(ComplianceTracesFile.client_id == cid)
    if fy:
        q = q.filter(ComplianceTracesFile.financial_year == fy)
    if ay:
        q = q.filter(ComplianceTracesFile.assessment_year == ay)
    if quarter:
        q = q.filter(ComplianceTracesFile.quarter == quarter)
    if return_type:
        q = q.filter(ComplianceTracesFile.return_type == return_type)
    rows = q.all()
    if not rows:
        return {"deleted": 0, "detail": "No data found for selected filters"}
    ids = [x.id for x in rows]
    dd_deleted = db.query(ComplianceTracesDeductee).filter(
        ComplianceTracesDeductee.client_id == cid,
        ComplianceTracesDeductee.traces_file_id.in_(ids),
    ).delete(synchronize_session=False)
    files_deleted = db.query(ComplianceTracesFile).filter(
        ComplianceTracesFile.client_id == cid,
        ComplianceTracesFile.id.in_(ids),
    ).delete(synchronize_session=False)
    db.commit()
    return {"deleted_files": files_deleted, "deleted_rows": dd_deleted}


def _transaction_like_record_type(ingestion_type: Literal["transactions", "tds_working"]) -> str:
    return "transaction" if ingestion_type == "transactions" else "tds_working"


_TRANSACTION_COMPARE_ALIASES: dict[str, list[str]] = {
    "record_key": ["record_key", "edox_id", "EDOX ID", "edox id", "transaction_id", "voucher_no", "voucher ref no", "vch no", "invoice_no", "invoice no", "invoice number", "id"],
    "accounting_date": ["accounting_date", "Accounting date", "Accounted Date"],
    "vch_typ": ["vch_typ", "vch typ", "voucher_type", "voucher type"],
    "voucher_no": ["voucher_no", "vch no", "voucher no", "voucher ref no"],
    "invoice_date": ["invoice_date", "Invoice date"],
    "invoice_no": ["invoice_no", "Invoice no", "Invoice number"],
    "party_name": ["party_name", "party name", "vendor_name", "vendor name", "deductee_name", "Deductee name"],
    "party_pan": ["party_pan", "party pan", "Party PAN", "vendor_pan", "pan", "PAN"],
    "party_tan": ["party_tan", "party tan", "Party TAN"],
    "party_acs_classification": ["party_acs_classification", "Party A/cs Classification"],
    "party_head_classification": ["party_head_classification", "Party - Head Classification"],
    "books_ledger_name": ["books_ledger_name", "Books Ledger Name", "ledger_name", "ledger name"],
    "expense_acs_classification": ["expense_acs_classification", "Expense A/cs Classification", "Expense Head"],
    "expense_head_classification": ["expense_head_classification", "Expense - Head Classification", "Expense Head"],
    "taxable_value": ["taxable_value", "taxable value", "taxable amount"],
    "gst_amount": ["gst_amount", "gst amount", "GST"],
    "other": ["other", "others", "Others"],
    "total_invoice_amount": ["total_invoice_amount", "Total invoice amount", "Total Invoice value"],
    "tds_rate": ["tds_rate", "tds rate", "TDS Rate"],
    "tds_deducted_date": ["tds_deducted_date", "tds deducted date", "TDS Deducted Date", "deduction_date", "Deduction Date"],
    "tds_payable_amount": ["tds_payable_amount", "TDS Payable amount", "books_tds"],
    "tds_receivable_amount": ["tds_receivable_amount", "TDS Receivable amount"],
    "narration": ["narration", "Narration", "description", "remarks"],
    "quarter": ["quarter", "Quarter"],
    "financial_year": ["financial_year", "fy", "fy (filing)", "FY (FILING)"],
    "vendor_code": ["vendor_code", "vendor_key", "party_pan", "party pan", "vendor_pan", "pan"],
    "expense_category": ["expense_category", "expense_head_classification", "expense head", "expense a/cs classification", "expense_acs_classification"],
    "section": ["section", "manual_section", "mapped_section", "section no", "section_code", "section number", "tds_section", "party_head_classification", "party - head classification"],
    "mapped_section": ["mapped_section"],
}

_TRANSACTION_COMPARE_NUMERIC_FIELDS = {
    "taxable_value",
    "gst_amount",
    "other",
    "total_invoice_amount",
    "tds_rate",
    "tds_payable_amount",
    "tds_receivable_amount",
}

_TRANSACTION_COMPARE_UPPER_FIELDS = {"party_pan", "party_tan", "vendor_code", "section", "mapped_section"}

_LEDGER_COMPARE_ALIASES: dict[str, list[str]] = {
    "record_key": ["record_key", "reference", "voucher_no", "Voucher Number", "id"],
    "accounting_date": ["accounting_date", "Accounting date", "acounting date", "date"],
    "books_ledger_name": ["books_ledger_name", "TDS Ledger name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name", "Ledger Name"],
    "voucher_type": ["voucher_type", "Voucher type", "vch_typ", "vch typ", "Vch Type"],
    "voucher_no": ["voucher_no", "Voucher Number", "reference", "vch no", "Vch No", "Vch No.", "ref_no", "Ref No", "ref no", "reference no"],
    "reference": ["reference", "Reference", "ref_no", "Ref No", "ref no", "reference no", "reference number", "voucher_no", "Voucher Number"],
    "ref_type": ["ref_type", "Ref Type", "ref type", "reference_type", "reference type", "bill_ref_type", "bill ref type"],
    "ref_no": ["ref_no", "Ref No", "ref no", "reference_no", "reference no", "reference number", "ref number", "bill ref no"],
    "branch": ["branch", "Branch", "branch_name", "Branch Name", "branch code", "location", "Location"],
    "party_name": [
        "party_name",
        "partname/A/c name",
        "party name",
        "a/c name",
        "vendor_name",
        "deductee_name",
        "against_ledger",
        "Against Ledger",
        "against ledger",
        "particulars",
        "Particulars",
    ],
    "against_ledger": ["against_ledger", "Against Ledger", "against ledger", "particulars", "Particulars", "party_name", "partname/A/c name"],
    "party_pan": ["party_pan", "Party PAN", "pan", "PAN"],
    "debit_amount": ["debit_amount", "Debit Amount", "debit"],
    "credit_amount": ["credit_amount", "Credit Amount", "credit"],
    "amount": ["amount", "Amount"],
    "against_invoice_no": ["against_invoice_no", "against INvoice no", "against Invoice no", "invoice_no", "Invoice no"],
    "against_invoice_date": ["against_invoice_date", "against Invoice date", "invoice_date", "Invoice date"],
    "narration": ["narration", "Narration", "description", "remarks"],
    "tagging": ["tagging", "Tagging", "manual_classification", "entry_type"],
    "entry_type": ["entry_type", "manual_classification", "tagging", "Tagging"],
    "transaction_map": ["transaction_map", "Transaction Map", "transaction map", "transaction_mapping", "transaction tagging"],
    "transaction_effect": [
        "transaction_effect",
        "Transaction Effect",
        "transaction effect",
        "transaction_effect_type",
        "transaction_effect_classification",
    ],
    "transaction_map_remarks": [
        "transaction_map_remarks",
        "Transaction Map Remarks",
        "transaction map remarks",
        "transaction_map_note",
    ],
}

_LEDGER_COMPARE_NUMERIC_FIELDS = {"debit_amount", "credit_amount", "amount"}
_LEDGER_COMPARE_UPPER_FIELDS = {"party_pan"}


def _transaction_compare_projection(payload: dict[str, Any], fallback_record_key: str = "") -> dict[str, Any]:
    source = dict(payload or {})
    projected: dict[str, Any] = {}
    for field_name, aliases in _TRANSACTION_COMPARE_ALIASES.items():
        fallback_value = source.get(field_name)
        value = _payload_find_value_strict(source, aliases, fallback_value)
        if field_name in {"accounting_date", "invoice_date", "tds_deducted_date"}:
            projected[field_name] = _normalize_ymd_date(value)
            continue
        if field_name in _TRANSACTION_COMPARE_NUMERIC_FIELDS:
            projected[field_name] = round(_safe_float(value), 6)
            continue
        text = str(value or "").strip()
        if field_name in _TRANSACTION_COMPARE_UPPER_FIELDS:
            text = text.upper()
        projected[field_name] = text
    if fallback_record_key and not str(projected.get("record_key") or "").strip():
        projected["record_key"] = str(fallback_record_key).strip()
    return projected


def _ledger_compare_projection(payload: dict[str, Any], fallback_record_key: str = "") -> dict[str, Any]:
    source = dict(payload or {})
    projected: dict[str, Any] = {}
    for field_name, aliases in _LEDGER_COMPARE_ALIASES.items():
        fallback_value = source.get(field_name)
        value = _payload_find_value_strict(source, aliases, fallback_value)
        if field_name in {"accounting_date", "against_invoice_date"}:
            projected[field_name] = _normalize_ymd_date(value)
            continue
        if field_name in _LEDGER_COMPARE_NUMERIC_FIELDS:
            projected[field_name] = round(_safe_float(value), 6)
            continue
        text = str(value or "").strip()
        if field_name in _LEDGER_COMPARE_UPPER_FIELDS:
            text = text.upper()
        projected[field_name] = text
    if fallback_record_key and not str(projected.get("record_key") or "").strip():
        projected["record_key"] = str(fallback_record_key).strip()
    return projected


def _transaction_changed_fields(existing_payload: dict[str, Any], incoming_payload: dict[str, Any], fallback_record_key: str = "") -> list[str]:
    existing_compare = _transaction_compare_projection(existing_payload, fallback_record_key=fallback_record_key)
    incoming_compare = _transaction_compare_projection(incoming_payload, fallback_record_key=fallback_record_key)
    changed_fields: list[str] = []
    for field_name in sorted(set(existing_compare.keys()) | set(incoming_compare.keys())):
        if str(existing_compare.get(field_name, "")) != str(incoming_compare.get(field_name, "")):
            changed_fields.append(field_name)
    return changed_fields


def _ledger_changed_fields(existing_payload: dict[str, Any], incoming_payload: dict[str, Any], fallback_record_key: str = "") -> list[str]:
    existing_compare = _ledger_compare_projection(existing_payload, fallback_record_key=fallback_record_key)
    incoming_compare = _ledger_compare_projection(incoming_payload, fallback_record_key=fallback_record_key)
    changed_fields: list[str] = []
    for field_name in sorted(set(existing_compare.keys()) | set(incoming_compare.keys())):
        if str(existing_compare.get(field_name, "")) != str(incoming_compare.get(field_name, "")):
            changed_fields.append(field_name)
    return changed_fields


def _ledger_duplicate_identity_text(identity: dict[str, Any]) -> str:
    source = identity if isinstance(identity, dict) else {}
    accounting_date = str(source.get("accounting_date") or "").strip()
    voucher_type = str(source.get("voucher_type") or "").strip()
    voucher_no = str(source.get("voucher_no") or "").strip()
    ref_type = str(source.get("ref_type") or "").strip()
    ref_no = str(source.get("ref_no") or "").strip()
    branch = str(source.get("branch") or "").strip()
    ledger_name = str(source.get("ledger_name") or "").strip()
    against_ledger = str(source.get("against_ledger") or "").strip()
    party_pan = str(source.get("party_pan") or "").strip().upper()
    debit_amount = f"{round(_safe_float(source.get('debit_amount')), 2):.2f}"
    credit_amount = f"{round(_safe_float(source.get('credit_amount')), 2):.2f}"
    parts = [
        ("Accounting date", accounting_date),
        ("Voucher type", voucher_type),
        ("Voucher no", voucher_no),
        ("Ref type", ref_type),
        ("Ref no", ref_no),
        ("Branch", branch),
        ("Ledger name", ledger_name),
        ("Against ledger", against_ledger),
        ("Party PAN", party_pan),
        ("Debit amount", debit_amount),
        ("Credit amount", credit_amount),
    ]
    return ", ".join([f"{label}: {value}" for label, value in parts if value])


def _resolve_transaction_record_key(payload: dict[str, Any], fallback: str = "") -> tuple[str, dict[str, str]]:
    source = dict(payload or {})
    explicit_key = str(source.get("record_key") or "").strip()
    if explicit_key:
        key = _truncate_record_key(explicit_key, max_length=128)
        _, identity = _compose_transaction_identity(source, fallback=key or fallback)
        return key or _truncate_record_key(fallback, max_length=128), identity
    explicit_edox_id = str(_payload_find_value(source, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip()
    if explicit_edox_id:
        key = _truncate_record_key(explicit_edox_id, max_length=128)
        _, identity = _compose_transaction_identity(source, fallback=key or fallback)
        return key or _truncate_record_key(fallback, max_length=128), identity
    transaction_id, identity = _compose_transaction_identity(source, fallback=fallback)
    key = _truncate_record_key(transaction_id, max_length=128) or _truncate_record_key(fallback, max_length=128)
    return key, identity


@router.get("/ingestion/{ingestion_type}/saved/options")
def get_saved_transaction_options(
    ingestion_type: Literal["transactions", "tds_working", "ledger"],
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    record_type = "ledger_entry" if ingestion_type == "ledger" else _transaction_like_record_type(ingestion_type)
    payload_rows = (
        db.query(TdsRecord.payload)
        .filter(
            TdsRecord.company_id == cid,
            TdsRecord.record_type == record_type,
            TdsRecord.status != "deleted",
        )
        .yield_per(1000)
    )
    fy_set: set[str] = set()
    for payload_value, in payload_rows:
        p = payload_value or {}
        fy = _resolve_payload_financial_year(p)
        if fy:
            fy_set.add(fy)
    return {"ingestion_type": ingestion_type, "fy": sorted(fy_set)}


@router.post("/ingestion/{ingestion_type}/save-summary")
def get_transaction_save_summary(
    ingestion_type: Literal["transactions", "tds_working", "ledger"],
    company_id: int,
    req: TransactionSaveSummaryRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_rows = list(req.rows or [])
    if not source_rows and str(req.validation_job_id or "").strip():
        source_rows = _validation_rows_from_job_or_404(
            company_id=cid,
            ingestion_type=ingestion_type,
            validation_job_id=req.validation_job_id,
        )
    if not source_rows:
        raise HTTPException(status_code=400, detail="No rows provided for save summary.")
    total_source_rows = len(source_rows)
    preview_limit = max(0, int(req.preview_limit or 0))
    if preview_limit > 0 and len(source_rows) > preview_limit:
        source_rows = source_rows[:preview_limit]
    scanned_source_rows = len(source_rows)
    preview_truncated = total_source_rows > scanned_source_rows
    record_type = "ledger_entry" if ingestion_type == "ledger" else _transaction_like_record_type(ingestion_type)
    candidate_keys: list[str] = []
    for index, source in enumerate(source_rows, start=1):
        payload = dict(source or {})
        fallback_key = str(
            payload.get("record_key")
            or payload.get("voucher_no")
            or payload.get("reference")
            or (f"LEDGER-{index}" if ingestion_type == "ledger" else f"TXN-{index}")
        ).strip()
        if ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(payload, fallback=fallback_key)
        else:
            key, _ = _resolve_transaction_record_key(payload, fallback=fallback_key)
        if key:
            candidate_keys.append(key)
    existing_rows_by_key = _find_records_by_keys(db, cid, record_type, candidate_keys)
    existing_by_key: dict[str, dict[str, Any]] = {}
    for key, row in existing_rows_by_key.items():
        if str(row.status or "").strip().lower() == "deleted":
            continue
        existing_by_key[key] = _json_safe(dict(row.payload or {}))

    counts: dict[str, int] = {"new": 0, "modified": 0, "deleted": 0, "duplicate": 0, "invalid": 0}
    items: list[dict[str, Any]] = []
    local_id_prefix = {
        "transactions": "tx-summary",
        "tds_working": "tdsw-summary",
        "ledger": "ledger-summary",
    }[ingestion_type]
    for index, source in enumerate(source_rows, start=1):
        payload = _json_safe(dict(source or {}))
        row_marked_deleted = bool(payload.get("__row_deleted"))
        payload.pop("__row_deleted", None)
        fallback_key = str(
            payload.get("record_key")
            or payload.get("voucher_no")
            or payload.get("reference")
            or (f"LEDGER-{index}" if ingestion_type == "ledger" else f"TXN-{index}")
        ).strip()
        if ingestion_type == "ledger":
            record_key, _ = _resolve_ledger_record_key(payload, fallback=fallback_key)
        else:
            record_key, _ = _resolve_transaction_record_key(payload, fallback=fallback_key)
        row_status = str(payload.get("status") or "valid").strip().lower()
        category = "new"
        changed_fields: list[str] = []
        validation_errors: list[str] = []
        existing_payload: dict[str, Any] = {}
        saveable = True

        if row_marked_deleted:
            existing_payload = existing_by_key.get(record_key, {})
            category = "deleted"
            row_status_label = "Deleted"
            saveable = bool(existing_payload)
            if not saveable:
                row_status_label = "Delete Skipped"
                validation_errors = ["Row marked for delete, but no saved record matched this record key."]
        elif row_status != "valid":
            category = "invalid"
            row_status_label = "Invalid"
            saveable = False
            errors_value = payload.get("errors")
            if isinstance(errors_value, list):
                validation_errors = [str(x).strip() for x in errors_value if str(x).strip()]
            if not validation_errors:
                validation_errors = ["Validation errors found in upload row."]
        else:
            existing_payload = existing_by_key.get(record_key, {})
            if existing_payload:
                changed_fields = (
                    _ledger_changed_fields(existing_payload, payload, fallback_record_key=record_key)
                    if ingestion_type == "ledger"
                    else _transaction_changed_fields(existing_payload, payload, fallback_record_key=record_key)
                )
                if changed_fields:
                    category = "modified"
                    row_status_label = "Modified"
                else:
                    category = "duplicate"
                    row_status_label = "Duplicate"
            else:
                row_status_label = "New"

        counts[category] = counts.get(category, 0) + 1
        items.append(
            {
                "local_id": f"{local_id_prefix}-{index}-{record_key or 'row'}",
                "record_key": record_key,
                "voucher_no": str(payload.get("voucher_no") or payload.get("reference") or ""),
                "accounting_date": _normalize_ymd_date(
                    _payload_find_value(payload, ["accounting_date", "Accounting date", "acounting date", "date"])
                ),
                "invoice_date": _normalize_ymd_date(
                    _payload_find_value(payload, ["invoice_date", "Invoice date", "against_invoice_date", "against Invoice date"])
                ),
                "tds_deducted_date": _normalize_ymd_date(
                    _payload_find_value(
                        payload,
                        [
                            "tds_deducted_date",
                            "TDS Deducted Date",
                            "tds deducted date",
                            "deduction_date",
                            "Deduction Date",
                            "against_invoice_date",
                            "against Invoice date",
                        ],
                    )
                ),
                "party_name": str(payload.get("party_name") or payload.get("against_ledger") or payload.get("partname/A/c name") or ""),
                "party_pan": str(payload.get("party_pan") or payload.get("pan") or ""),
                "section": str(payload.get("section") or payload.get("tagging") or payload.get("entry_type") or ""),
                "amount": _safe_float(
                    payload.get("amount"),
                    _safe_float(payload.get("taxable_value"), _safe_float(payload.get("debit_amount"), _safe_float(payload.get("credit_amount")))),
                ),
                "status": str(payload.get("status") or ""),
                "category": category,
                "row_status": row_status_label,
                "saveable": saveable,
                "changed_fields": changed_fields,
                "validation_errors": validation_errors,
                "existing_data": existing_payload,
                "new_data": payload,
            }
        )

    return {
        "ingestion_type": ingestion_type,
        "count": len(items),
        "source_total_rows": total_source_rows,
        "source_scanned_rows": scanned_source_rows,
        "preview_truncated": preview_truncated,
        "items": items,
        "summary": counts,
    }


@router.get("/ingestion/{ingestion_type}/save-summary/rows")
def get_transaction_save_summary_rows(
    ingestion_type: Literal["transactions", "tds_working", "ledger"],
    company_id: int,
    validation_job_id: str,
    page: int = 1,
    page_size: int = 100,
    q: str = "",
    sort_by: str = "voucher_no",
    sort_dir: Literal["asc", "desc"] = "asc",
    _: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_rows = _validation_rows_from_job_or_404(
        company_id=cid,
        ingestion_type=ingestion_type,
        validation_job_id=validation_job_id,
    )
    query = str(q or "").strip().lower()
    filtered_rows: list[dict[str, Any]] = []
    for source in source_rows:
        payload = dict(source or {})
        if query:
            haystack = json.dumps(payload, ensure_ascii=False, default=str).lower()
            if query not in haystack:
                continue
        filtered_rows.append(payload)

    sort_key = str(sort_by or "").strip()
    if sort_key:
        reverse = str(sort_dir or "").strip().lower() == "desc"
        filtered_rows.sort(
            key=lambda item: _save_summary_sort_value(item, sort_key),
            reverse=reverse,
        )

    safe_page_size = max(25, min(500, int(page_size or 100)))
    safe_page = max(1, int(page or 1))
    total = len(filtered_rows)
    start = (safe_page - 1) * safe_page_size
    if start >= total and total > 0:
        safe_page = max(1, math.ceil(total / safe_page_size))
        start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size
    page_rows = filtered_rows[start:end]

    record_type = "ledger_entry" if ingestion_type == "ledger" else _transaction_like_record_type(ingestion_type)
    candidate_keys: list[str] = []
    for index, source in enumerate(page_rows, start=start + 1):
        payload = dict(source or {})
        fallback_key = str(
            payload.get("record_key")
            or payload.get("voucher_no")
            or payload.get("reference")
            or (f"LEDGER-{index}" if ingestion_type == "ledger" else f"TXN-{index}")
        ).strip()
        if ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(payload, fallback=fallback_key)
        else:
            key, _ = _resolve_transaction_record_key(payload, fallback=fallback_key)
        if key:
            candidate_keys.append(key)
    existing_rows_by_key = _find_records_by_keys(db, cid, record_type, candidate_keys)
    existing_by_key: dict[str, dict[str, Any]] = {}
    for key, row in existing_rows_by_key.items():
        if str(row.status or "").strip().lower() == "deleted":
            continue
        existing_by_key[key] = _json_safe(dict(row.payload or {}))

    items, page_summary = _build_transaction_save_summary_items(
        ingestion_type=ingestion_type,
        source_rows=page_rows,
        existing_by_key=existing_by_key,
        local_id_start_index=start + 1,
    )
    return {
        "ingestion_type": ingestion_type,
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "has_more": end < total,
        "items": items,
        "summary": page_summary,
    }


@router.post("/ingestion/chart_of_accounts/save-summary")
def get_chart_of_accounts_save_summary(
    company_id: int,
    req: TransactionSaveSummaryRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_rows = list(req.rows or [])
    if not source_rows and str(req.validation_job_id or "").strip():
        source_rows = _validation_rows_from_job_or_404(
            company_id=cid,
            ingestion_type="chart_of_accounts",
            validation_job_id=req.validation_job_id,
        )
    if not source_rows:
        raise HTTPException(status_code=400, detail="No rows provided for save summary.")
    total_source_rows = len(source_rows)
    preview_limit = max(0, int(req.preview_limit or 0))
    if preview_limit > 0 and len(source_rows) > preview_limit:
        source_rows = source_rows[:preview_limit]
    scanned_source_rows = len(source_rows)
    preview_truncated = total_source_rows > scanned_source_rows
    normalized_rows: list[dict[str, Any]] = []
    candidate_keys: list[str] = []
    for index, source in enumerate(source_rows, start=1):
        normalized = _normalize_coa_row_payload(_json_safe(dict(source or {})))
        record_key = _coa_record_key(normalized, fallback=f"COA-{index}")
        normalized["record_key"] = record_key
        normalized_rows.append(normalized)
        if record_key:
            candidate_keys.append(record_key)

    existing_rows_by_key = _find_records_by_keys(db, cid, "chart_of_accounts", candidate_keys)
    existing_by_key: dict[str, dict[str, Any]] = {}
    for key, row in existing_rows_by_key.items():
        if str(row.status or "").strip().lower() == "deleted":
            continue
        existing_by_key[key] = _json_safe(dict(row.payload or {}))

    row_counts: dict[str, int] = {"new": 0, "modified": 0, "duplicate": 0, "invalid": 0}
    row_items: list[dict[str, Any]] = []
    for index, payload in enumerate(normalized_rows, start=1):
        record_key = str(payload.get("record_key") or "")
        row_status = str(payload.get("status") or "valid").strip().lower()
        category = "new"
        changed_fields: list[str] = []
        validation_errors: list[str] = []
        existing_payload: dict[str, Any] = {}
        saveable = True
        if row_status != "valid":
            category = "invalid"
            row_status_label = "Invalid"
            saveable = False
            validation_errors = ["Validation errors found in upload row."]
        else:
            existing_payload = existing_by_key.get(record_key, {})
            if existing_payload:
                changed_fields = _coa_changed_fields(existing_payload, payload)
                if changed_fields:
                    category = "modified"
                    row_status_label = "Modified"
                else:
                    category = "duplicate"
                    row_status_label = "Duplicate"
            else:
                row_status_label = "New"
        row_counts[category] = row_counts.get(category, 0) + 1
        row_items.append(
            {
                "local_id": f"coa-summary-{index}-{record_key or 'row'}",
                "row_no": index,
                "record_key": record_key,
                "ledger_name": str(payload.get("ledger_name") or ""),
                "hierarchy": str(payload.get("hierarchy") or ""),
                "primary_group": str(payload.get("primary_group") or ""),
                "secondary_group": str(payload.get("secondary_group") or ""),
                "category": str(payload.get("category") or "Expense"),
                "mapping_update": str(payload.get("mapping_update") or "auto"),
                "status": str(payload.get("status") or ""),
                "summary_status": row_status_label,
                "summary_category": category,
                "saveable": saveable,
                "changed_fields": changed_fields,
                "validation_errors": validation_errors,
                "existing_data": existing_payload,
                "new_data": payload,
            }
        )

    mapping_source_by_primary: dict[str, dict[str, Any]] = {}
    for row in normalized_rows:
        primary = str(row.get("primary_group") or "").strip()
        if not primary:
            continue
        if primary not in mapping_source_by_primary:
            mapping_source_by_primary[primary] = _normalize_coa_mapping_payload(
                primary,
                {
                    "primary_group": primary,
                    "secondary_group": row.get("secondary_group") or "",
                    "category": row.get("category") or "",
                    "mapping_update": row.get("mapping_update") or "auto",
                },
            )
    mapping_candidate_keys = [_coa_mapping_record_key(primary) for primary in mapping_source_by_primary.keys()]
    mapping_existing_rows = _find_records_by_keys(db, cid, "chart_of_accounts_mapping", mapping_candidate_keys)
    mapping_existing_by_key: dict[str, dict[str, Any]] = {}
    for key, row in mapping_existing_rows.items():
        if str(row.status or "").strip().lower() == "deleted":
            continue
        mapping_existing_by_key[key] = _json_safe(dict(row.payload or {}))

    mapping_counts: dict[str, int] = {"new": 0, "modified": 0, "duplicate": 0}
    mapping_items: list[dict[str, Any]] = []
    for index, (primary, source_payload) in enumerate(mapping_source_by_primary.items(), start=1):
        record_key = _coa_mapping_record_key(primary)
        existing_payload = mapping_existing_by_key.get(record_key, {})
        changed_fields: list[str] = []
        if existing_payload:
            changed_fields = []
            existing_normalized = _normalize_coa_mapping_payload(primary, existing_payload)
            incoming_normalized = _normalize_coa_mapping_payload(primary, source_payload)
            for field_name in ["category", "mapping_update", "secondary_group"]:
                if str(existing_normalized.get(field_name) or "") != str(incoming_normalized.get(field_name) or ""):
                    changed_fields.append(field_name)
            if changed_fields:
                summary_category = "modified"
                summary_status = "Modified"
            else:
                summary_category = "duplicate"
                summary_status = "Duplicate"
        else:
            summary_category = "new"
            summary_status = "New"
        mapping_counts[summary_category] = mapping_counts.get(summary_category, 0) + 1
        mapping_items.append(
            {
                "local_id": f"coa-mapping-summary-{index}-{record_key or primary}",
                "record_key": record_key,
                "primary_group": primary,
                "secondary_group": str(source_payload.get("secondary_group") or ""),
                "category": str(source_payload.get("category") or "Expense"),
                "mapping_update": str(source_payload.get("mapping_update") or "auto"),
                "summary_category": summary_category,
                "summary_status": summary_status,
                "saveable": True,
                "changed_fields": changed_fields,
                "existing_data": existing_payload,
                "new_data": source_payload,
            }
        )

    return {
        "ingestion_type": "chart_of_accounts",
        "count": len(row_items),
        "source_total_rows": total_source_rows,
        "source_scanned_rows": scanned_source_rows,
        "preview_truncated": preview_truncated,
        "items": row_items,
        "summary": row_counts,
        "mapping_count": len(mapping_items),
        "mapping_items": mapping_items,
        "mapping_summary": mapping_counts,
    }


@router.get("/ingestion/chart_of_accounts/saved")
def load_saved_chart_of_accounts(
    company_id: int,
    search: str = "",
    view: Literal["all", "preview", "mapping"] = "all",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    include_preview = view in {"all", "preview"}
    include_mapping = view in {"all", "mapping"}
    query = _normalize_key(search)
    out: list[dict[str, Any]] = []
    if include_preview:
        rows = (
            db.query(TdsRecord.record_key, TdsRecord.payload)
            .filter(
                TdsRecord.company_id == cid,
                TdsRecord.record_type == "chart_of_accounts",
                TdsRecord.status != "deleted",
            )
            .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
            .all()
        )
        for record_key, payload in rows:
            normalized = _normalize_coa_row_payload(dict(payload or {}))
            normalized["record_key"] = str(normalized.get("record_key") or record_key or "").strip()
            if query:
                haystack = " | ".join(
                    [
                        str(normalized.get("ledger_name") or ""),
                        str(normalized.get("hierarchy") or ""),
                        str(normalized.get("primary_group") or ""),
                        str(normalized.get("secondary_group") or ""),
                        str(normalized.get("category") or ""),
                    ]
                ).lower()
                if query not in haystack:
                    continue
            out.append(normalized)

    mapping_out: list[dict[str, Any]] = []
    if include_mapping:
        mapping_rows = (
            db.query(TdsRecord.record_key, TdsRecord.payload)
            .filter(
                TdsRecord.company_id == cid,
                TdsRecord.record_type == "chart_of_accounts_mapping",
                TdsRecord.status != "deleted",
            )
            .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
            .all()
        )
        seen_primary: set[str] = set()
        for record_key, payload in mapping_rows:
            normalized = _normalize_coa_mapping_payload(
                (payload or {}).get("primary_group") or "",
                dict(payload or {}),
            )
            primary = str(normalized.get("primary_group") or "").strip()
            if not primary:
                continue
            primary_key = _normalize_key(primary)
            if primary_key in seen_primary:
                continue
            seen_primary.add(primary_key)
            normalized["record_key"] = str(record_key or _coa_mapping_record_key(primary))
            mapping_out.append(normalized)

    return {
        "ingestion_type": "chart_of_accounts",
        "view": view,
        "found": len(out) > 0 or len(mapping_out) > 0,
        "rows": out,
        "count": len(out),
        "mappings": mapping_out,
        "mapping_count": len(mapping_out),
    }


@router.get("/ingestion/chart_of_accounts/mappings")
def list_chart_of_accounts_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == cid,
            TdsRecord.record_type == "chart_of_accounts_mapping",
            TdsRecord.status != "deleted",
        )
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .all()
    )
    out: list[dict[str, Any]] = []
    seen_primary: set[str] = set()
    for record_key, payload in rows:
        normalized = _normalize_coa_mapping_payload((payload or {}).get("primary_group") or "", dict(payload or {}))
        primary = str(normalized.get("primary_group") or "").strip()
        if not primary:
            continue
        primary_key = _normalize_key(primary)
        if primary_key in seen_primary:
            continue
        seen_primary.add(primary_key)
        normalized["record_key"] = str(record_key or _coa_mapping_record_key(primary))
        out.append(normalized)
    out.sort(key=lambda item: str(item.get("primary_group") or "").lower())
    return {"count": len(out), "rows": out}


@router.post("/ingestion/chart_of_accounts/mappings/save")
def save_chart_of_accounts_mappings(
    company_id: int,
    req: ChartOfAccountsMappingSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    inserted = 0
    updated = 0
    skipped = 0
    for source in req.rows:
        payload = _normalize_coa_mapping_payload(source.primary_group, source.model_dump())
        primary = str(payload.get("primary_group") or "").strip()
        if not primary:
            skipped += 1
            continue
        record_key = _coa_mapping_record_key(primary)
        if not record_key:
            skipped += 1
            continue
        existing = _find_record(db, cid, "chart_of_accounts_mapping", record_key)
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type="chart_of_accounts_mapping",
                record_key=record_key,
                payload=payload,
                status="active",
            ),
        )
        if existing:
            updated += 1
        else:
            inserted += 1
    _log_audit_event(
        db,
        cid,
        event_type="coa_mapping_save",
        actor=actor,
        module="ingestion",
        entity_type="chart_of_accounts_mapping",
        entity_key="coa-mapping-bulk",
        status="saved",
        details={"inserted": inserted, "updated": updated, "skipped": skipped},
    )
    db.commit()
    return {"detail": "COA mappings saved", "inserted": inserted, "updated": updated, "skipped": skipped}


@router.get("/ingestion/chart_of_accounts/tds-ledger-mappings")
def list_tds_payable_ledger_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload, TdsRecord.updated_at, TdsRecord.created_at)
        .filter(
            TdsRecord.company_id == cid,
            TdsRecord.record_type == "tds_payable_ledger_mapping",
            TdsRecord.status != "deleted",
        )
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .all()
    )
    out: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for record_key, payload, updated_at, created_at in rows:
        normalized = _normalize_tds_payable_ledger_mapping_payload(dict(payload or {}))
        ledger_name = str(normalized.get("ledger_name") or "").strip()
        if not ledger_name:
            continue
        resolved_key = str(
            record_key
            or _tds_payable_ledger_mapping_record_key(
                normalized.get("ledger_name"),
                normalized.get("hierarchy"),
                normalized.get("branch"),
            )
        ).strip()
        if not resolved_key:
            continue
        canonical_key = _normalize_key(resolved_key)
        if canonical_key in seen_keys:
            continue
        seen_keys.add(canonical_key)
        normalized["record_key"] = resolved_key
        timestamp = updated_at or created_at
        normalized["updated_at"] = timestamp.isoformat() if isinstance(timestamp, datetime) else ""
        out.append(normalized)
    out.sort(
        key=lambda item: (
            str(item.get("ledger_name") or "").lower(),
            str(item.get("branch") or "").lower(),
            str(item.get("hierarchy") or "").lower(),
        )
    )
    return {"count": len(out), "rows": out}


@router.post("/ingestion/chart_of_accounts/tds-ledger-mappings/save")
def save_tds_payable_ledger_mappings(
    company_id: int,
    req: TdsPayableLedgerMappingSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    received = len(req.rows or [])
    inserted = 0
    updated = 0
    skipped = 0
    skipped_missing_key = 0
    skipped_duplicate_in_request = 0
    skipped_locked = 0
    skipped_unchanged = 0
    seen_keys: set[str] = set()
    prepared: list[tuple[str, dict[str, Any]]] = []
    for source in req.rows:
        payload = _normalize_tds_payable_ledger_mapping_payload(source.model_dump())
        record_key = _tds_payable_ledger_mapping_record_key(
            payload.get("ledger_name"),
            payload.get("hierarchy"),
            payload.get("branch"),
        )
        if not record_key:
            skipped += 1
            skipped_missing_key += 1
            continue
        canonical_key = _normalize_key(record_key)
        if canonical_key in seen_keys:
            skipped += 1
            skipped_duplicate_in_request += 1
            continue
        seen_keys.add(canonical_key)
        prepared.append((record_key, payload))

    existing_by_key = _find_records_by_keys(
        db,
        cid,
        "tds_payable_ledger_mapping",
        [key for key, _ in prepared],
    )

    for record_key, payload in prepared:
        existing = existing_by_key.get(record_key)
        if existing:
            if existing.locked:
                skipped += 1
                skipped_locked += 1
                continue
            existing_payload = _normalize_tds_payable_ledger_mapping_payload(dict(existing.payload or {}))
            existing_status = str(existing.status or "").strip().lower()
            if existing_payload == payload and existing_status == "active":
                skipped += 1
                skipped_unchanged += 1
                continue
            existing.payload = payload
            existing.amount = None
            existing.notes = None
            existing.status = "active"
            existing.updated_at = datetime.utcnow()
            updated += 1
        else:
            created = TdsRecord(
                company_id=cid,
                record_type="tds_payable_ledger_mapping",
                record_key=record_key,
                payload=payload,
                status="active",
            )
            db.add(created)
            existing_by_key[record_key] = created
            inserted += 1
    _log_audit_event(
        db,
        cid,
        event_type="tds_payable_ledger_mapping_save",
        actor=actor,
        module="ingestion",
        entity_type="tds_payable_ledger_mapping",
        entity_key="tds-payable-ledger-mapping-bulk",
        status="saved",
        details={
            "received": received,
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
            "skipped_missing_key": skipped_missing_key,
            "skipped_duplicate_in_request": skipped_duplicate_in_request,
            "skipped_locked": skipped_locked,
            "skipped_unchanged": skipped_unchanged,
        },
    )
    db.commit()
    return {
        "detail": "TDS payable ledger mappings saved",
        "company_id": cid,
        "received": received,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "skipped_missing_key": skipped_missing_key,
        "skipped_duplicate_in_request": skipped_duplicate_in_request,
        "skipped_locked": skipped_locked,
        "skipped_unchanged": skipped_unchanged,
    }


@router.get("/ingestion/ledger/voucher-mappings")
def list_ledger_voucher_mappings(
    company_id: int,
    fy: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    selected_fy = _coerce_financial_year_label(fy)
    if not selected_fy:
        raise HTTPException(status_code=400, detail="Select FY/Tax Year first to load Voucher Mapping.")
    derived_defaults = _derive_ledger_voucher_mapping_defaults(db, cid, financial_year=selected_fy)
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == cid,
            TdsRecord.record_type == "ledger_voucher_mapping",
            TdsRecord.status != "deleted",
        )
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .all()
    )
    out_by_key: dict[str, dict[str, Any]] = {}
    for record_key, payload in rows:
        normalized = _normalize_ledger_voucher_mapping_payload(dict(payload or {}), selected_financial_year=selected_fy)
        row_fy = _coerce_financial_year_label(normalized.get("financial_year"))
        if row_fy != selected_fy:
            continue
        voucher_type = str(normalized.get("voucher_type") or "").strip()
        if not voucher_type:
            continue
        computed_key = _ledger_voucher_mapping_record_key(
            normalized.get("branch"),
            normalized.get("voucher_type"),
            row_fy or selected_fy,
        )
        resolved_key = str(computed_key or record_key or "").strip()
        if not resolved_key:
            continue
        canonical_key = _normalize_key(computed_key or resolved_key)
        if canonical_key in out_by_key:
            continue
        baseline = derived_defaults.get(canonical_key, {})
        out_by_key[canonical_key] = {
            "record_key": resolved_key,
            "financial_year": row_fy or selected_fy,
            "branch": str(normalized.get("branch") or baseline.get("branch") or "").strip(),
            "voucher_type": str(normalized.get("voucher_type") or baseline.get("voucher_type") or "").strip(),
            "tds_computation_status": str(normalized.get("tds_computation_status") or "include").strip().lower(),
            "mapping_update": str(normalized.get("mapping_update") or "auto").strip().lower(),
            "row_count": int(baseline.get("row_count") or 0),
        }
    for canonical_key, item in derived_defaults.items():
        if canonical_key in out_by_key:
            continue
        out_by_key[canonical_key] = {
            "record_key": str(item.get("record_key") or "").strip(),
            "financial_year": str(item.get("financial_year") or selected_fy).strip(),
            "branch": str(item.get("branch") or "").strip(),
            "voucher_type": str(item.get("voucher_type") or "").strip(),
            "tds_computation_status": str(item.get("tds_computation_status") or "include").strip().lower(),
            "mapping_update": str(item.get("mapping_update") or "auto").strip().lower(),
            "row_count": int(item.get("row_count") or 0),
        }
    out = list(out_by_key.values())
    out.sort(
        key=lambda item: (
            str(item.get("branch") or "").lower(),
            str(item.get("voucher_type") or "").lower(),
        )
    )
    return {"count": len(out), "rows": out, "financial_year": selected_fy}


@router.post("/ingestion/ledger/voucher-mappings/save")
def save_ledger_voucher_mappings(
    company_id: int,
    req: LedgerVoucherMappingSaveRequest,
    fy: str = "",
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    selected_fy = _coerce_financial_year_label(fy)
    if not selected_fy:
        raise HTTPException(status_code=400, detail="Select FY/Tax Year first to save Voucher Mapping.")
    actor = _user_actor(user)
    received = len(req.rows or [])
    inserted = 0
    updated = 0
    skipped = 0
    skipped_missing_key = 0
    skipped_duplicate_in_request = 0
    skipped_locked = 0
    skipped_unchanged = 0
    seen_keys: set[str] = set()
    prepared: list[tuple[str, dict[str, Any]]] = []
    for source in req.rows:
        payload = _normalize_ledger_voucher_mapping_payload(source.model_dump(), selected_financial_year=selected_fy)
        payload["financial_year"] = selected_fy
        record_key = _ledger_voucher_mapping_record_key(
            payload.get("branch"),
            payload.get("voucher_type"),
            selected_fy,
        )
        if not record_key:
            skipped += 1
            skipped_missing_key += 1
            continue
        canonical_key = _normalize_key(record_key)
        if canonical_key in seen_keys:
            skipped += 1
            skipped_duplicate_in_request += 1
            continue
        seen_keys.add(canonical_key)
        prepared.append((record_key, payload))

    existing_by_key = _find_records_by_keys(
        db,
        cid,
        "ledger_voucher_mapping",
        [key for key, _ in prepared],
    )

    for record_key, payload in prepared:
        existing = existing_by_key.get(record_key)
        if existing:
            if existing.locked:
                skipped += 1
                skipped_locked += 1
                continue
            existing_payload = _normalize_ledger_voucher_mapping_payload(
                dict(existing.payload or {}),
                selected_financial_year=selected_fy,
            )
            existing_status = str(existing.status or "").strip().lower()
            if existing_payload == payload and existing_status == "active":
                skipped += 1
                skipped_unchanged += 1
                continue
            existing.payload = payload
            existing.amount = None
            existing.notes = None
            existing.status = "active"
            existing.updated_at = datetime.utcnow()
            updated += 1
        else:
            created = TdsRecord(
                company_id=cid,
                record_type="ledger_voucher_mapping",
                record_key=record_key,
                payload=payload,
                status="active",
            )
            db.add(created)
            existing_by_key[record_key] = created
            inserted += 1
    _log_audit_event(
        db,
        cid,
        event_type="ledger_voucher_mapping_save",
        actor=actor,
        module="ingestion",
        entity_type="ledger_voucher_mapping",
        entity_key="ledger-voucher-mapping-bulk",
        status="saved",
        details={
            "financial_year": selected_fy,
            "received": received,
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
            "skipped_missing_key": skipped_missing_key,
            "skipped_duplicate_in_request": skipped_duplicate_in_request,
            "skipped_locked": skipped_locked,
            "skipped_unchanged": skipped_unchanged,
        },
    )
    db.commit()
    return {
        "detail": "Ledger voucher mappings saved",
        "company_id": cid,
        "financial_year": selected_fy,
        "received": received,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "skipped_missing_key": skipped_missing_key,
        "skipped_duplicate_in_request": skipped_duplicate_in_request,
        "skipped_locked": skipped_locked,
        "skipped_unchanged": skipped_unchanged,
    }


@router.get("/ingestion/{ingestion_type}/saved")
def load_saved_transactions(
    ingestion_type: Literal["transactions", "tds_working", "ledger"],
    company_id: int,
    fy: str = "",
    basis: Literal["accounting", "invoice"] = "accounting",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    selected_fy = _normalize_financial_year_label(fy)
    if ingestion_type == "ledger":
        cache_key = (cid, ingestion_type, selected_fy, basis)
        signature = _record_type_signature(db, cid, "ledger_entry")
        cached = _ingestion_saved_cache_get(cache_key, signature)
        if cached is not None:
            return cached

        rows = (
            db.query(TdsRecord.record_key, TdsRecord.payload)
            .filter(
                TdsRecord.company_id == cid,
                TdsRecord.record_type == "ledger_entry",
                TdsRecord.status != "deleted",
            )
            .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
            .yield_per(1000)
        )
        out: list[dict[str, Any]] = []
        for record_key, payload in rows:
            p = dict(payload or {})
            fallback_key = str(record_key or "").strip()
            resolved_key = str(p.get("record_key") or "").strip() or fallback_key
            if not resolved_key:
                resolved_key, _ = _resolve_ledger_record_key(p, fallback=fallback_key)
            if resolved_key:
                p["record_key"] = resolved_key

            if selected_fy:
                row_fy = _resolve_payload_financial_year(p)
                if row_fy:
                    p["financial_year"] = row_fy
                if row_fy != selected_fy:
                    continue
            else:
                explicit_fy = _coerce_financial_year_label(
                    p.get("financial_year") or p.get("accounting_fy") or p.get("invoice_fy") or p.get("fy")
                )
                if explicit_fy and not str(p.get("financial_year") or "").strip():
                    p["financial_year"] = explicit_fy
            out.append(p)
        response = {
            "ingestion_type": ingestion_type,
            "found": len(out) > 0,
            "rows": out,
            "count": len(out),
            "filters": {"fy": selected_fy or "ALL", "basis": basis},
        }
        _ingestion_saved_cache_set(cache_key, signature, response)
        return response

    transaction_record_type = _transaction_like_record_type(ingestion_type)
    cache_key = (cid, ingestion_type, selected_fy, basis)
    signature = _record_type_signature(db, cid, transaction_record_type)
    cached = _ingestion_saved_cache_get(cache_key, signature)
    if cached is not None:
        return cached
    rows = (
        db.query(TdsRecord.record_key, TdsRecord.payload)
        .filter(
            TdsRecord.company_id == cid,
            TdsRecord.record_type == transaction_record_type,
            TdsRecord.status != "deleted",
        )
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .yield_per(1000)
    )
    out: list[dict[str, Any]] = []
    for record_key, payload in rows:
        p = dict(payload or {})
        fallback_key = str(record_key or "").strip()
        if not str(p.get("record_key") or "").strip():
            p["record_key"] = fallback_key
        has_transaction_id = bool(str(p.get("transaction_id") or "").strip())
        has_voucher_no = bool(str(p.get("voucher_no") or "").strip())
        if not has_transaction_id or not has_voucher_no:
            transaction_id, identity = _compose_transaction_identity(p, fallback=fallback_key)
            if not has_transaction_id:
                p["transaction_id"] = transaction_id or fallback_key
            if not has_voucher_no:
                p["voucher_no"] = identity["voucher_no"] or fallback_key
        acc_fy = _fy_from_date(p.get("accounting_date"))
        inv_fy = _fy_from_date(p.get("invoice_date"))
        p["accounting_fy"] = acc_fy
        p["invoice_fy"] = inv_fy
        if selected_fy:
            if basis == "accounting" and acc_fy != selected_fy:
                continue
            if basis == "invoice" and inv_fy != selected_fy:
                continue
        out.append(p)
    response = {
        "ingestion_type": ingestion_type,
        "found": len(out) > 0,
        "rows": out,
        "count": len(out),
        "filters": {"fy": selected_fy or "ALL", "basis": basis},
    }
    _ingestion_saved_cache_set(cache_key, signature, response)
    return response


def _delete_saved_transactions_core(
    db: Session,
    cid: int,
    ingestion_type: Literal["transactions", "tds_working", "ledger", "chart_of_accounts"],
    record_keys: list[str],
) -> dict[str, Any]:
    keys = [str(k).strip() for k in record_keys if str(k).strip()]
    if not keys:
        return {"deleted": 0, "detail": "No record keys provided"}
    record_type = (
        "ledger_entry"
        if ingestion_type == "ledger"
        else "chart_of_accounts"
        if ingestion_type == "chart_of_accounts"
        else _transaction_like_record_type(ingestion_type)
    )
    deleted = db.query(TdsRecord).filter(
        TdsRecord.company_id == cid,
        TdsRecord.record_type == record_type,
        TdsRecord.record_key.in_(keys),
    ).delete(synchronize_session=False)
    db.commit()
    return {"ingestion_type": ingestion_type, "deleted": deleted}


@router.delete("/ingestion/{ingestion_type}/saved")
def delete_saved_transactions(
    ingestion_type: Literal["transactions", "tds_working", "ledger", "chart_of_accounts"],
    company_id: int,
    req: TransactionDeleteRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _delete_saved_transactions_core(db, cid, ingestion_type, req.record_keys)


@router.post("/ingestion/{ingestion_type}/saved/delete")
def delete_saved_transactions_via_post(
    ingestion_type: Literal["transactions", "tds_working", "ledger", "chart_of_accounts"],
    company_id: int,
    req: TransactionDeleteRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _delete_saved_transactions_core(db, cid, ingestion_type, req.record_keys)


@router.post("/ingestion/{ingestion_type}/commit")
def commit_ingestion_rows(
    ingestion_type: Literal["transactions", "ledger", "traces", "tds_working", "chart_of_accounts"],
    company_id: int,
    req: IngestionCommitRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_rows = list(req.rows or [])
    if not source_rows and str(req.validation_job_id or "").strip():
        source_rows = _validation_rows_from_job_or_404(
            company_id=cid,
            ingestion_type=ingestion_type,
            validation_job_id=req.validation_job_id,
        )
    if not source_rows:
        raise HTTPException(status_code=400, detail="No rows provided for commit")

    mapping = {
        "transactions": "transaction",
        "ledger": "ledger_entry",
        "traces": "traces",
        "tds_working": "tds_working",
        "chart_of_accounts": "chart_of_accounts",
    }
    record_type = mapping[ingestion_type]
    is_transaction_like = ingestion_type in {"transactions", "tds_working"}
    is_data_ingestion_compute_source = ingestion_type in {"transactions", "tds_working", "ledger"}
    supports_duplicate_mode = ingestion_type in {"transactions", "tds_working", "ledger", "chart_of_accounts"}
    upload_log = (
        db.query(TdsUploadLog)
        .filter(
            TdsUploadLog.company_id == cid,
            TdsUploadLog.upload_id == req.upload_id,
            TdsUploadLog.ingestion_type == ingestion_type,
        )
        .order_by(TdsUploadLog.updated_at.desc(), TdsUploadLog.id.desc())
        .first()
    )
    upload_file_name = str((upload_log.file_name if upload_log else "") or "").strip()
    inserted = 0
    skipped = 0
    challan_auto_created = 0
    challan_auto_updated = 0
    committed_rows: list[dict[str, Any]] = []
    actor = _user_actor(user)
    duplicates_info: list[dict[str, Any]] = []
    intra_batch_key_collisions = 0
    existing_lookup_keys: list[str] = []
    for index, raw_row in enumerate(source_rows, start=1):
        probe_payload = dict(raw_row or {})
        probe_status = str(probe_payload.get("status") or "valid").strip().lower()
        if probe_status == "ignored" and ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(
                probe_payload,
                fallback=str(probe_payload.get("record_key") or f"{record_type}-{index}").strip(),
            )
            if key:
                existing_lookup_keys.append(key)
            continue
        if probe_status != "valid":
            continue
        fallback_probe_key = str(
            probe_payload.get("record_key")
            or probe_payload.get("voucher_no")
            or probe_payload.get("challan_no")
            or f"{record_type}-{index}"
        ).strip()
        if ingestion_type == "chart_of_accounts":
            key = _coa_record_key(probe_payload, fallback=fallback_probe_key)
        elif is_transaction_like:
            key, _ = _resolve_transaction_record_key(probe_payload, fallback=fallback_probe_key)
        elif ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(probe_payload, fallback=fallback_probe_key)
        else:
            key = fallback_probe_key
        if key:
            existing_lookup_keys.append(key)
    existing_by_key = _find_records_by_keys(db, cid, record_type, existing_lookup_keys)
    seeded_existing_keys = set(existing_by_key.keys())

    def _next_intra_batch_key(base_key: str, payload: dict[str, Any], row_index: int) -> str:
        raw_base = str(base_key or "").strip() or f"{record_type}-{row_index}"
        source_row = str(payload.get("__source_row_number") or payload.get("row_number") or row_index).strip()
        payload_fingerprint = sha1(
            json.dumps(_json_safe(payload), sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")
        ).hexdigest()[:10]
        candidate = _truncate_record_key(f"{raw_base}#R{source_row}-{payload_fingerprint}", max_length=128)
        if not candidate:
            candidate = _truncate_record_key(f"{raw_base}-{payload_fingerprint}", max_length=128)
        suffix = 1
        while candidate in existing_by_key:
            candidate = _truncate_record_key(f"{raw_base}#R{source_row}-{payload_fingerprint}-{suffix}", max_length=128)
            suffix += 1
        return candidate

    for row_index, row in enumerate(source_rows, start=1):
        row_payload = dict(row or {})
        if ingestion_type == "chart_of_accounts":
            row_payload = _normalize_coa_row_payload(row_payload)
        if is_data_ingestion_compute_source:
            source_columns = [str(k).strip() for k in row_payload.keys() if str(k).strip() and not str(k).startswith("__")]
            row_payload["data_ingestion_upload_id"] = req.upload_id
            row_payload["data_ingestion_batch"] = req.upload_id
            row_payload["data_ingestion_file_name"] = str(
                row_payload.get("data_ingestion_file_name")
                or row_payload.get("source_file_name")
                or row_payload.get("book_name")
                or upload_file_name
                or ""
            ).strip()
            row_payload["data_ingestion_book"] = str(
                row_payload.get("data_ingestion_book")
                or row_payload.get("book_name")
                or row_payload.get("source_book")
                or row_payload.get("data_ingestion_file_name")
                or ""
            ).strip()
            row_payload["data_ingestion_source"] = "data_ingestion"
            row_payload["source_columns"] = source_columns
            row_payload["ingested_at"] = datetime.utcnow().isoformat()

        status = str(row_payload.get("status") or "valid").strip().lower()
        if status == "ignored" and ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(
                row_payload,
                fallback=str(row_payload.get("record_key") or f"{record_type}-{inserted + skipped + 1}").strip(),
            )
            if existing_by_key.get(key):
                skipped += 1
                continue
            row_payload["record_key"] = key
            ignored_payload = {**row_payload, "status": "ignored"}
            created = TdsRecord(
                company_id=cid,
                record_type=record_type,
                record_key=key,
                payload=ignored_payload,
                amount=_safe_float(row_payload.get("amount")),
                status="ignored",
                notes="Ignored during ledger ingestion",
            )
            db.add(created)
            existing_by_key[key] = created
            inserted += 1
            continue
        if status != "valid":
            skipped += 1
            continue
        fallback_key = str(
            row_payload.get("record_key")
            or row_payload.get("voucher_no")
            or row_payload.get("challan_no")
            or f"{record_type}-{inserted + skipped + 1}"
        ).strip()
        if ingestion_type == "chart_of_accounts":
            key = _coa_record_key(row_payload, fallback=fallback_key)
            row_payload["record_key"] = key
        elif is_transaction_like:
            key, transaction_identity = _resolve_transaction_record_key(row_payload, fallback=fallback_key)
            row_payload["record_key"] = key
            row_payload["transaction_id"] = str(row_payload.get("transaction_id") or key).strip()
            if transaction_identity["accounting_date"] and not str(row_payload.get("accounting_date") or "").strip():
                row_payload["accounting_date"] = transaction_identity["accounting_date"]
            if transaction_identity["vch_typ"] and not str(row_payload.get("vch_typ") or "").strip():
                row_payload["vch_typ"] = transaction_identity["vch_typ"]
            if transaction_identity["voucher_no"] and not str(row_payload.get("voucher_no") or "").strip():
                row_payload["voucher_no"] = transaction_identity["voucher_no"]
            if transaction_identity["party_name"] and not str(row_payload.get("party_name") or "").strip():
                row_payload["party_name"] = transaction_identity["party_name"]
            if transaction_identity["party_pan"] and not str(row_payload.get("party_pan") or "").strip():
                row_payload["party_pan"] = transaction_identity["party_pan"]
        elif ingestion_type == "ledger":
            key, _ = _resolve_ledger_record_key(row_payload, fallback=fallback_key)
            row_payload["record_key"] = key
            if not str(row_payload.get("financial_year") or "").strip():
                resolved_row_fy = _resolve_payload_financial_year(row_payload)
                if resolved_row_fy:
                    row_payload["financial_year"] = resolved_row_fy
        else:
            key = fallback_key
        existing = existing_by_key.get(key)
        if existing and str(existing.status or "").strip().lower() == "deleted":
            # Treat soft-deleted rows as absent so uploads can re-create keys cleanly.
            existing_by_key.pop(key, None)
            existing = None
        if existing and key not in seeded_existing_keys and supports_duplicate_mode:
            # This key was created earlier in the same commit request.
            # Preserve all selected rows by assigning a deterministic, unique key for this row.
            key = _next_intra_batch_key(key, row_payload, row_index)
            row_payload["record_key"] = key
            existing = None
            intra_batch_key_collisions += 1
        if existing:
            if supports_duplicate_mode and req.mode == "prompt":
                existing_payload = dict(existing.payload or {})
                incoming_payload = dict(row_payload or {})
                changed_fields = (
                    _ledger_changed_fields(existing_payload, incoming_payload, fallback_record_key=key)
                    if ingestion_type == "ledger"
                    else _coa_changed_fields(existing_payload, incoming_payload)
                    if ingestion_type == "chart_of_accounts"
                    else _transaction_changed_fields(existing_payload, incoming_payload, fallback_record_key=key)
                )
                duplicates_info.append(
                    {
                        "record_key": key,
                        "existing_data": existing_payload,
                        "new_data": incoming_payload,
                        "changed_fields": sorted(changed_fields),
                    }
                )
                skipped += 1
                continue
            if supports_duplicate_mode and req.mode == "overwrite":
                existing.payload = row_payload
                existing.amount = _safe_float(row_payload.get("amount"), _safe_float(row_payload.get("deduction_amount")))
                existing.updated_at = datetime.utcnow()
                inserted += 1
                continue
            if supports_duplicate_mode and req.mode == "append":
                append_key = f"{key}-APPEND-{datetime.utcnow().strftime('%H%M%S%f')}"
                while append_key in existing_by_key:
                    append_key = f"{key}-APPEND-{datetime.utcnow().strftime('%H%M%S%f')}"
                key = append_key
            else:
                skipped += 1
                continue
        created = TdsRecord(
            company_id=cid,
            record_type=record_type,
            record_key=key,
            payload=row_payload,
            amount=_safe_float(row_payload.get("amount"), _safe_float(row_payload.get("deduction_amount"))),
            notes=f"Committed via ingestion:{ingestion_type}",
            status="active",
        )
        db.add(created)
        existing_by_key[key] = created
        if ingestion_type == "traces":
            result = _sync_challan_from_traces(db, cid, row_payload, actor)
            if result == "created":
                challan_auto_created += 1
            elif result == "updated":
                challan_auto_updated += 1
            committed_rows.append(row_payload)
        inserted += 1

    traces_file_id: int | None = None
    if ingestion_type == "traces" and committed_rows:
        structured = _structured_from_rows(committed_rows)
        summary_structured = structured.get("summary") or {}
        traces_row = _persist_traces_data(
            db,
            cid,
            structured,
            summary_structured,
            {
                "tan": (structured.get("batch_header") or {}).get("tan"),
                "financial_year": "",
                "assessment_year": "",
                "quarter": "",
                "return_type": "",
            },
        )
        traces_file_id = traces_row.id

    summary = {
        "inserted": inserted,
        "skipped": skipped,
        "committed_rows": inserted + skipped,
        "intra_batch_key_collisions": intra_batch_key_collisions,
        "challan_auto_created": challan_auto_created,
        "challan_auto_updated": challan_auto_updated,
        "traces_file_id": traces_file_id,
    }
    if supports_duplicate_mode and req.mode == "prompt" and duplicates_info:
        db.rollback()
        label = "ledger" if ingestion_type == "ledger" else "chart of accounts" if ingestion_type == "chart_of_accounts" else "transaction"
        return {
            "conflict": True,
            "message": f"Duplicate {label} records found",
            "duplicates_count": len(duplicates_info),
            "duplicates": duplicates_info[:200],
        }
    _log_upload(db, cid, req.upload_id, ingestion_type, ingestion_type, "committed", summary)
    _log_audit_event(
        db,
        cid,
        event_type="upload_committed",
        actor=actor,
        module="ingestion",
        entity_type="upload",
        entity_key=req.upload_id,
        status="committed",
        details={"ingestion_type": ingestion_type, **summary},
    )
    db.commit()
    return {"detail": "Ingestion committed", "upload_id": req.upload_id, **summary}


@router.get("/ingestion/ledger/ignored")
def ignored_ledger_entries(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = (
        db.query(TdsRecord)
        .filter(TdsRecord.company_id == cid, TdsRecord.record_type == "ledger_entry")
        .order_by(TdsRecord.updated_at.desc())
        .all()
    )
    ignored = [_serialize_record(x) for x in rows if (x.payload or {}).get("status") == "ignored"]
    return {"count": len(ignored), "rows": ignored}


@router.get("/masters/{area}")
def list_master_records(
    area: str,
    company_id: int,
    entity_id: int | None = None,
    q: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _resolve_entity_scope(company_id, entity_id)
    record_type = _master_type_or_404(area)
    rows = _list_records(db, cid, record_type)
    q_norm = _normalize_key(q) if q else ""
    status_norm = _normalize_key(status) if status else ""
    filtered: list[dict[str, Any]] = []
    for row in rows:
        item = _serialize_record(row)
        haystack = f"{item['record_key']} {(item['payload'] or {})}".lower()
        if q_norm and q_norm not in haystack:
            continue
        if status_norm and _normalize_key(item.get("status")) != status_norm:
            continue
        filtered.append(item)
    return {"area": area, "count": len(filtered), "rows": filtered}


@router.post("/masters/{area}/save")
def save_master_record(
    area: str,
    company_id: int,
    req: MasterSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _resolve_entity_scope(company_id, req.entity_id)
    actor = _user_actor(user)
    record_type = _master_type_or_404(area)
    requested_key = req.record_key
    if area == "deductee":
        requested_key = _deductee_record_key_from_payload(req.payload or {}, req.record_key)
        if not requested_key:
            raise HTTPException(status_code=400, detail="Valid PAN is required to generate Deductee ID")
    existing = _find_record(db, cid, record_type, requested_key)
    validated_payload = _validate_master_payload(db, cid, area, requested_key, req.payload, existing)
    row = _upsert_record(
        db,
        cid,
        TdsUpsert(
            record_type=record_type,
            record_key=requested_key,
            payload=validated_payload,
            status=req.status,
        ),
    )
    db.commit()
    _log_audit_event(
        db,
        cid,
        event_type="master_change",
        actor=actor,
        module="masters",
        entity_type=record_type,
        entity_key=requested_key,
        status="saved",
        details={"area": area, "entity_id": cid},
        before_values=(existing.payload or {}) if existing else {},
        after_values=validated_payload,
    )
    db.commit()
    db.refresh(row)
    return {"detail": "Saved", "record": _serialize_record(row)}


@router.post("/masters/{area}/upload-preview")
def preview_master_upload(
    area: str,
    company_id: int,
    req: MasterUploadRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    _master_type_or_404(area)
    preview_rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    for index, row in enumerate(req.rows, start=2):
        key = str(row.get("record_key") or row.get("code") or row.get("id") or f"{area}-{index}").strip()
        payload = dict(row)
        payload.pop("record_key", None)
        if area == "deductee":
            key = _deductee_record_key_from_payload(payload, key)
        try:
            normalized = _validate_master_payload(db, cid, area, key, payload)
            preview_rows.append({"record_key": key, "status": "valid", "payload": normalized})
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, str) else "Validation failed"
            preview_rows.append({"record_key": key, "status": "invalid", "payload": payload})
            errors.append({"row_number": index, "error_code": "VALIDATION", "message": detail, "row_data": {"record_key": key, **payload}})
    return {
        "area": area,
        "total_rows": len(preview_rows),
        "valid_rows": sum(1 for x in preview_rows if x["status"] == "valid"),
        "invalid_rows": sum(1 for x in preview_rows if x["status"] == "invalid"),
        "preview_rows": preview_rows,
        "errors": errors,
    }


@router.post("/masters/{area}/upload-commit")
def commit_master_upload(
    area: str,
    company_id: int,
    req: MasterUploadRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    record_type = _master_type_or_404(area)
    inserted = 0
    updated = 0
    skipped = 0
    for row in req.rows:
        if str(row.get("status") or "") == "invalid":
            skipped += 1
            continue
        key = str(row.get("record_key") or "").strip()
        payload = dict(row.get("payload") or {})
        if area == "deductee":
            key = _deductee_record_key_from_payload(payload, key)
        if not key:
            skipped += 1
            continue
        existing = _find_record(db, cid, record_type, key)
        normalized = _validate_master_payload(db, cid, area, key, payload, existing)
        _upsert_record(
            db,
            cid,
            TdsUpsert(record_type=record_type, record_key=key, payload=normalized, status="active"),
        )
        if existing:
            updated += 1
        else:
            inserted += 1
    _log_audit_event(
        db,
        cid,
        event_type="master_upload_commit",
        actor=actor,
        module="masters",
        entity_type=record_type,
        entity_key=f"{area}-bulk",
        status="committed",
        details={"area": area, "entity_id": cid, "inserted": inserted, "updated": updated, "skipped": skipped},
    )
    db.commit()
    return {"detail": "Upload committed", "inserted": inserted, "updated": updated, "skipped": skipped}


@router.get("/masters/vendor/template")
def download_vendor_template(
    company_id: int,
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _company_scope(company_id)
    wb = Workbook()
    ws = wb.active
    ws.title = "VendorMaster"
    ws.append(
        [
            "name",
            "pan",
            "gstin",
            "tan",
            "email",
            "phone_number",
            "address",
        ]
    )
    ws.append(
        [
            "Example Vendor",
            "ABCDE1234F",
            "29ABCDE1234F1Z5",
            "ABCD12345E",
            "vendor@example.com",
            "9876543210",
            "Bengaluru, Karnataka",
        ]
    )
    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=tds_vendor_template.xlsx"},
    )


@router.get("/masters/customer/template")
def download_customer_template(
    company_id: int,
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _company_scope(company_id)
    wb = Workbook()
    ws = wb.active
    ws.title = "CustomerMaster"
    ws.append(
        [
            "name",
            "pan",
            "gstin",
            "tan",
            "email",
            "phone_number",
            "address",
        ]
    )
    ws.append(
        [
            "Example Customer",
            "ABCDE1234F",
            "29ABCDE1234F1Z5",
            "ABCD12345E",
            "customer@example.com",
            "9876543210",
            "Bengaluru, Karnataka",
        ]
    )
    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=tds_customer_template.xlsx"},
    )


@router.get("/masters/deductee/template")
def download_deductee_template(
    company_id: int,
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    _company_scope(company_id)
    wb = Workbook()
    ws = wb.active
    ws.title = "DeducteeMaster"
    ws.append(
        [
            "Name",
            "PAN",
            "Residential",
            "Person",
            "Employee",
        ]
    )
    ws.append(["Example Deductee", "ABCDE1234F", "Resident", "Individual", "No"])
    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=tds_deductee_template.xlsx"},
    )


@router.post("/masters/deductee/upload-file")
async def upload_deductee_file(
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    raw = await file.read()
    rows = _parse_file_rows(file.filename or "deductee_upload.xlsx", raw)
    inserted = 0
    updated = 0
    skipped = 0
    errors: list[dict[str, Any]] = []

    for index, source_row in enumerate(rows, start=2):
        payload = dict(source_row or {})
        key = _deductee_record_key_from_payload(payload, "")
        if not key:
            skipped += 1
            errors.append({"row_number": index, "message": "Valid PAN is required"})
            continue
        existing = _find_record(db, cid, "deductee_master", key)
        try:
            normalized = _validate_master_payload(db, cid, "deductee", key, payload, existing)
        except HTTPException as exc:
            skipped += 1
            errors.append({"row_number": index, "message": str(exc.detail)})
            continue
        _upsert_record(db, cid, TdsUpsert(record_type="deductee_master", record_key=key, payload=normalized, status="active"))
        if existing:
            updated += 1
        else:
            inserted += 1

    _log_audit_event(
        db,
        cid,
        event_type="master_upload_commit",
        actor=actor,
        module="masters",
        entity_type="deductee_master",
        entity_key="deductee-file-upload",
        status="committed",
        details={"inserted": inserted, "updated": updated, "skipped": skipped, "file_name": file.filename or ""},
    )
    db.commit()
    return {"detail": "Deductee upload processed", "inserted": inserted, "updated": updated, "skipped": skipped, "errors": errors}


@router.get("/deductees")
def list_deductees(
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, entity_id)
    rows = _list_records(db, eid, "deductee_master")
    active_rows = [row for row in rows if str(row.status or "").lower() != "deleted"]
    latest = max([row.updated_at for row in active_rows if row.updated_at], default=None)
    return {
        "entity_id": eid,
        "count": len(active_rows),
        "snapshot_version": latest.isoformat() if latest else "",
        "rows": [_serialize_deductee_row(row) for row in active_rows],
    }


@router.post("/deductees/validate")
def validate_deductees(
    req: DeducteeValidateRequest,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, req.entity_id)
    errors: list[dict[str, Any]] = []
    seen_pans: dict[str, int] = {}
    for idx, row in enumerate(req.rows, start=1):
        payload = row.model_dump()
        try:
            normalized = _normalize_deductee_payload(payload)
            pan = normalized["pan"]
            if pan in seen_pans:
                errors.append({"row": idx, "field": "pan", "reason": f"Duplicate PAN in payload (first row {seen_pans[pan]})"})
            else:
                seen_pans[pan] = idx
        except HTTPException as exc:
            errors.append({"row": idx, "field": "row", "reason": str(exc.detail)})
    db_rows = _list_records(db, eid, "deductee_master")
    existing_pans = {_normalize_pan((x.payload or {}).get("pan")): x.record_key for x in db_rows if str(x.status or "").lower() != "deleted"}
    for idx, row in enumerate(req.rows, start=1):
        pan = _normalize_pan(row.pan)
        if pan and pan in existing_pans and (not row.id):
            errors.append({"row": idx, "field": "pan", "reason": "PAN already exists for this entity"})
    return {"entity_id": eid, "valid": len(errors) == 0, "errors": errors}


@router.post("/deductees/upload-preview")
async def upload_deductees_preview(
    entity_id: int,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, entity_id)
    raw = await file.read()
    parsed_rows = _parse_file_rows(file.filename or "deductee_upload.xlsx", raw)
    preview_rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    seen_pans: set[str] = set()
    for idx, source_row in enumerate(parsed_rows, start=2):
        try:
            normalized = _normalize_deductee_payload(source_row)
            pan = normalized["pan"]
            if pan in seen_pans:
                errors.append({"row_number": idx, "error_code": "DUPLICATE_PAN", "message": "Duplicate PAN in upload", "row_data": source_row})
                preview_rows.append({"row_number": idx, "status": "invalid", "errors": ["Duplicate PAN in upload"], "payload": source_row})
                continue
            seen_pans.add(pan)
            preview_rows.append({"row_number": idx, "status": "valid", "errors": [], "payload": normalized})
        except HTTPException as exc:
            errors.append({"row_number": idx, "error_code": "VALIDATION", "message": str(exc.detail), "row_data": source_row})
            preview_rows.append({"row_number": idx, "status": "invalid", "errors": [str(exc.detail)], "payload": source_row})
    return {
        "entity_id": eid,
        "file_name": file.filename or "",
        "total_rows": len(preview_rows),
        "valid_rows": sum(1 for x in preview_rows if x["status"] == "valid"),
        "invalid_rows": sum(1 for x in preview_rows if x["status"] == "invalid"),
        "preview_rows": preview_rows,
        "errors": errors,
    }


@router.post("/deductees/batch-save")
def batch_save_deductees(
    req: DeducteeBatchSaveRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, req.entity_id)
    actor = _user_actor(user)
    existing_rows = _list_records(db, eid, "deductee_master")
    existing_by_id = {row.id: row for row in existing_rows}
    active_rows = [row for row in existing_rows if str(row.status or "").lower() != "deleted"]
    latest = max([row.updated_at for row in active_rows if row.updated_at], default=None)
    server_version = latest.isoformat() if latest else ""
    if req.client_version is not None and str(req.client_version or "") != server_version:
        raise HTTPException(status_code=409, detail="Data changed on server. Refresh before saving.")

    requested_pans: dict[str, str] = {}
    def ensure_no_duplicate_pan(pan: str, tag: str) -> None:
        key = _normalize_pan(pan)
        if key in requested_pans:
            raise HTTPException(status_code=409, detail=f"Duplicate PAN in save payload: {key}")
        requested_pans[key] = tag

    created = 0
    updated = 0
    deleted = 0
    failed: list[dict[str, Any]] = []

    for item in req.create:
        try:
            normalized = _normalize_deductee_payload(item.model_dump())
            ensure_no_duplicate_pan(normalized["pan"], f"create:{normalized['deductee_id']}")
            exists_pan = db.query(TdsRecord).filter(TdsRecord.company_id == eid, TdsRecord.record_type == "deductee_master").all()
            if any(_normalize_pan((r.payload or {}).get("pan")) == normalized["pan"] and str(r.status or "").lower() != "deleted" for r in exists_pan):
                raise HTTPException(status_code=409, detail=f"PAN already exists: {normalized['pan']}")
            row = _upsert_record(db, eid, TdsUpsert(record_type="deductee_master", record_key=normalized["deductee_id"], payload={**normalized, "created_by": actor, "updated_by": actor}, status="active"))
            _log_audit_event(db, eid, "deductee_create", actor, "deductees", "deductee_master", row.record_key, "created", {"entity_id": eid}, {}, normalized)
            created += 1
        except HTTPException as exc:
            failed.append({"operation": "create", "pan": item.pan, "reason": str(exc.detail)})

    for item in req.update:
        try:
            if not item.id or item.id not in existing_by_id:
                raise HTTPException(status_code=404, detail="Deductee row not found for update")
            row = existing_by_id[item.id]
            if str(row.status or "").lower() == "deleted":
                raise HTTPException(status_code=409, detail="Cannot update deleted row")
            normalized = _normalize_deductee_payload(item.model_dump())
            ensure_no_duplicate_pan(normalized["pan"], f"update:{row.record_key}")
            clash = db.query(TdsRecord).filter(TdsRecord.company_id == eid, TdsRecord.record_type == "deductee_master").all()
            for r in clash:
                if r.id == row.id or str(r.status or "").lower() == "deleted":
                    continue
                if _normalize_pan((r.payload or {}).get("pan")) == normalized["pan"]:
                    raise HTTPException(status_code=409, detail=f"PAN already exists: {normalized['pan']}")
            before = dict(row.payload or {})
            row.record_key = normalized["deductee_id"]
            row.payload = {**before, **normalized, "updated_by": actor}
            row.status = "active"
            row.updated_at = datetime.utcnow()
            _log_audit_event(db, eid, "deductee_update", actor, "deductees", "deductee_master", row.record_key, "updated", {"entity_id": eid}, before, row.payload)
            updated += 1
        except HTTPException as exc:
            failed.append({"operation": "update", "id": item.id, "reason": str(exc.detail)})

    for item in req.delete:
        try:
            row_id = int(item.get("id") or 0)
            if not row_id or row_id not in existing_by_id:
                raise HTTPException(status_code=404, detail="Deductee row not found for delete")
            row = existing_by_id[row_id]
            before = dict(row.payload or {})
            row.status = "deleted"
            row.payload = {**before, "deleted_by": actor, "deleted_at": datetime.utcnow().isoformat()}
            row.updated_at = datetime.utcnow()
            _log_audit_event(db, eid, "deductee_delete", actor, "deductees", "deductee_master", row.record_key, "deleted", {"entity_id": eid}, before, row.payload)
            deleted += 1
        except HTTPException as exc:
            failed.append({"operation": "delete", "id": item.get("id"), "reason": str(exc.detail)})

    if failed:
        db.rollback()
        return {"ok": False, "entity_id": eid, "created": 0, "updated": 0, "deleted": 0, "failed": failed}

    db.commit()
    fresh = [row for row in _list_records(db, eid, "deductee_master") if str(row.status or "").lower() != "deleted"]
    latest_after = max([row.updated_at for row in fresh if row.updated_at], default=None)
    return {
        "ok": True,
        "entity_id": eid,
        "created": created,
        "updated": updated,
        "deleted": deleted,
        "failed": [],
        "snapshot_version": latest_after.isoformat() if latest_after else "",
        "rows": [_serialize_deductee_row(row) for row in fresh],
    }


@router.post("/deductees/traces/playwright/start")
def start_traces_playwright_session(
    req: TracesPlaywrightStartRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, req.entity_id)
    actor = _user_actor(user)
    user_id = str(req.user_id or "").strip().upper()
    password = str(req.password or "")

    if not user_id:
        raise HTTPException(status_code=400, detail="User ID is required")
    if not password:
        raise HTTPException(status_code=400, detail="Password is required")
    if not TRACES_PLAYWRIGHT_HELPER.exists():
        raise HTTPException(status_code=500, detail="TRACES Playwright helper script is missing")
    if not TRACES_PLAYWRIGHT_MODULE.exists():
        raise HTTPException(
            status_code=500,
            detail="Playwright runtime not found. Ensure module/compliance_26AS/backend dependencies are installed.",
        )

    traces_url = "https://traces.tdscpc.gov.in/auth/login/loginScreen"
    session_id = f"traces-{uuid4().hex}"
    session_dir = TRACES_PLAYWRIGHT_SESSION_ROOT / session_id
    status_file = session_dir / "status.json"
    command_file = session_dir / "command.json"
    _write_json_file(
        status_file,
        {
            "session_id": session_id,
            "state": "queued",
            "message": "Session queued for browser launch.",
            "started_at": _now_iso(),
            "updated_at": _now_iso(),
            "current_url": "",
        },
    )

    with TRACES_PLAYWRIGHT_LOCK:
        # Keep one active session per company/user for clear manual control.
        for existing_id, existing in list(TRACES_PLAYWRIGHT_SESSIONS.items()):
            if int(existing.get("company_id") or 0) != int(eid):
                continue
            if str(existing.get("actor") or "") != actor:
                continue
            existing_status = _collect_traces_session_status(existing)
            if not _session_is_terminal(str(existing_status.get("state") or "")):
                _stop_traces_session_process(existing, "Stopped due to new TRACES Playwright session request.")

        env = os.environ.copy()
        env.update(
            {
                "EDOX_TRACES_SESSION_ID": session_id,
                "EDOX_TRACES_STATUS_FILE": str(status_file),
                "EDOX_TRACES_COMMAND_FILE": str(command_file),
                "EDOX_TRACES_USER_ID": user_id,
                "EDOX_TRACES_PASSWORD": password,
                "EDOX_TRACES_URL": traces_url,
                "EDOX_PLAYWRIGHT_MODULE_PATH": str(TRACES_PLAYWRIGHT_MODULE),
            }
        )
        creationflags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) if os.name == "nt" else 0
        try:
            process = subprocess.Popen(
                ["node", str(TRACES_PLAYWRIGHT_HELPER)],
                cwd=str(PROJECT_ROOT),
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Failed to launch Playwright helper: {exc}") from exc

        TRACES_PLAYWRIGHT_SESSIONS[session_id] = {
            "session_id": session_id,
            "company_id": eid,
            "entity_id": eid,
            "actor": actor,
            "process": process,
            "pid": process.pid,
            "state": "starting",
            "message": "Launching browser session.",
            "current_url": "",
            "status_file": str(status_file),
            "command_file": str(command_file),
            "session_dir": str(session_dir),
            "started_at": _now_iso(),
            "updated_at": _now_iso(),
            "traces_url": traces_url,
        }
        status = _collect_traces_session_status(TRACES_PLAYWRIGHT_SESSIONS[session_id])

    _log_audit_event(
        db,
        eid,
        event_type="traces_playwright_start",
        actor=actor,
        module="deductees",
        entity_type="traces_login_session",
        entity_key=session_id,
        status="started",
        details={"entity_id": eid, "traces_url": traces_url, "pid": status.get("pid")},
    )
    db.commit()
    return {
        "success": True,
        "session": status,
    }


@router.get("/deductees/traces/playwright/status")
def get_traces_playwright_session_status(
    session_id: str,
    company_id: int,
    _: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    session = _get_scoped_traces_session(session_id, cid, actor)
    with TRACES_PLAYWRIGHT_LOCK:
        status = _collect_traces_session_status(session)
    return {"success": True, "session": status}


@router.post("/deductees/traces/playwright/continue")
def continue_traces_playwright_session(
    req: TracesPlaywrightSessionRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    session = _get_scoped_traces_session(req.session_id, cid, actor)

    with TRACES_PLAYWRIGHT_LOCK:
        status = _collect_traces_session_status(session)
        state = str(status.get("state") or "")
        if _session_is_terminal(state) and state != "still_on_login":
            return {"success": True, "session": status}
        _set_traces_session_command(Path(session["command_file"]), "continue")
        session["state"] = "continue_requested"
        session["message"] = "Continue signal sent to Playwright helper."
        session["updated_at"] = _now_iso()
        status = _collect_traces_session_status(session)

    _log_audit_event(
        db,
        cid,
        event_type="traces_playwright_continue",
        actor=actor,
        module="deductees",
        entity_type="traces_login_session",
        entity_key=req.session_id,
        status="commanded",
        details={"action": "continue"},
    )
    db.commit()
    return {"success": True, "session": status}


@router.post("/deductees/traces/playwright/stop")
def stop_traces_playwright_session(
    req: TracesPlaywrightSessionRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    session = _get_scoped_traces_session(req.session_id, cid, actor)

    with TRACES_PLAYWRIGHT_LOCK:
        _stop_traces_session_process(session, "Stopped by user from EDOX.")
        status = _collect_traces_session_status(session)

    _log_audit_event(
        db,
        cid,
        event_type="traces_playwright_stop",
        actor=actor,
        module="deductees",
        entity_type="traces_login_session",
        entity_key=req.session_id,
        status="stopped",
        details={"action": "stop"},
    )
    db.commit()
    return {"success": True, "session": status}


@router.get("/lower-no-deduction/list")
def list_lower_no_deduction(
    entity_id: int,
    company_id: int,
    financial_year: str | None = None,
    validation_status: str | None = None,
    search: str | None = None,
    page: int = 1,
    page_size: int = 200,
    sort_by: str = "updated_at",
    sort_dir: str = "desc",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    eid = _resolve_entity_scope(company_id, entity_id)
    query = db.query(LowerNoDeduction).filter(LowerNoDeduction.entity_id == eid)
    if financial_year:
        query = query.filter(LowerNoDeduction.financial_year == str(financial_year).strip())
    if validation_status:
        query = query.filter(LowerNoDeduction.validation_status == _normalize_lnd_validation_status(validation_status))
    rows = query.all()
    deductee_lookup = _build_deductee_lookup(db, eid)
    serialized_rows = [_serialize_lnd_row(row, deductee_lookup=deductee_lookup) for row in rows]

    q = str(search or "").strip().lower()
    if q:
        serialized_rows = [
            row
            for row in serialized_rows
            if q in str(row.get("deductee_name") or "").lower()
            or q in str(row.get("pan") or "").lower()
            or q in str(row.get("certificate_number") or "").lower()
            or q in str(row.get("financial_year") or "").lower()
        ]

    safe_sort_by = str(sort_by or "updated_at").strip().lower()
    safe_sort_dir = str(sort_dir or "desc").strip().lower()
    reverse = safe_sort_dir != "asc"

    def sort_key(item: dict[str, Any]) -> Any:
        if safe_sort_by in {"deductee_name", "pan", "financial_year", "certificate_number", "validation_status", "validity_status"}:
            return str(item.get(safe_sort_by) or "").lower()
        if safe_sort_by == "created_at":
            return str(item.get("created_at") or "")
        return str(item.get("updated_at") or "")

    serialized_rows.sort(key=sort_key, reverse=reverse)
    safe_page = max(1, int(page or 1))
    safe_page_size = min(1000, max(1, int(page_size or 200)))
    total = len(serialized_rows)
    start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size

    return {
        "entity_id": eid,
        "count": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "rows": serialized_rows[start:end],
    }


@router.post("/lower-no-deduction/save")
def save_lower_no_deduction(
    req: LowerNoDeductionSaveRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _require_lower_no_deduction_write_access(user)
    eid = _resolve_entity_scope(company_id, req.entity_id)
    actor = _user_actor(user)
    deductee_lookup = _build_deductee_lookup(db, eid)
    existing_rows = db.query(LowerNoDeduction).filter(LowerNoDeduction.entity_id == eid).all()
    existing_by_id = {int(row.id): row for row in existing_rows}
    existing_by_key = {
        (
            _normalize_pan(row.pan),
            str(row.financial_year or "").strip(),
            str(row.certificate_number or "").strip().lower(),
        ): row
        for row in existing_rows
    }

    input_rows = req.rows or req.certificates
    selected_fy = str(req.selected_financial_year or "").strip()
    if selected_fy and not _is_valid_financial_year(selected_fy):
        raise HTTPException(status_code=400, detail="Selected financial year must be in YYYY-YY format")

    input_fys = sorted(
        {
            str(getattr(row, "financial_year", "") or "").strip()
            for row in input_rows
            if str(getattr(row, "financial_year", "") or "").strip()
        }
    )
    if selected_fy:
        if any(fy != selected_fy for fy in input_fys):
            raise HTTPException(
                status_code=400,
                detail=f"All rows must match selected financial year {selected_fy}",
            )
    elif len(input_fys) > 1:
        raise HTTPException(
            status_code=400,
            detail="Mixed financial years in a single save request are not allowed",
        )
    expected_fy = selected_fy or (input_fys[0] if len(input_fys) == 1 else "")

    created = 0
    updated = 0
    failures: list[dict[str, Any]] = []
    saved_rows: list[LowerNoDeduction] = []

    for idx, source_row in enumerate(input_rows, start=1):
        row_dict = source_row.model_dump()
        normalized, errors = _normalize_lnd_row_payload(row_dict, deductee_lookup=deductee_lookup)
        row_id = source_row.id
        row_key = (
            _normalize_pan(normalized.get("pan")),
            str(normalized.get("financial_year") or "").strip(),
            str(normalized.get("certificate_number") or "").strip().lower(),
        )

        if errors:
            failures.append({"row_number": idx, "errors": errors, "row": row_dict})
            continue

        row_fy = str(normalized.get("financial_year") or "").strip()
        if expected_fy and row_fy and row_fy != expected_fy:
            failures.append(
                {
                    "row_number": idx,
                    "errors": [f"Financial year must match selected FY {expected_fy}"],
                    "row": row_dict,
                }
            )
            continue

        target = existing_by_id.get(int(row_id)) if row_id else None
        if target:
            before_values = _lnd_audit_values(
                row_id=target.id,
                entity_id=eid,
                deductee_id=target.deductee_id,
                deductee_name=str(normalized.get("deductee_name") or ""),
                pan=target.pan,
                financial_year=target.financial_year,
                certificate_number=target.certificate_number,
                validation_status=target.validation_status,
                validity_status=target.validity_status,
                remarks=target.remarks or "",
            )
            old_key = (
                _normalize_pan(target.pan),
                str(target.financial_year or "").strip(),
                str(target.certificate_number or "").strip().lower(),
            )
            clash = existing_by_key.get(row_key)
            if clash and clash.id != target.id:
                failures.append(
                    {
                        "row_number": idx,
                        "errors": ["Duplicate entry for same PAN + Financial Year + Certificate Number"],
                        "row": row_dict,
                    }
                )
                continue
            existing_by_key.pop(old_key, None)
            target.deductee_id = int(normalized["deductee_id"])
            target.pan = str(normalized["pan"])
            target.financial_year = str(normalized["financial_year"])
            target.certificate_number = str(normalized["certificate_number"])
            target.validation_status = _normalize_lnd_validation_status(normalized.get("validation_status"))
            target.validity_status = str(normalized.get("validity_status") or "unknown")
            target.remarks = str(normalized.get("remarks") or "")
            target.updated_by = actor
            target.updated_at = datetime.utcnow()
            existing_by_key[row_key] = target
            saved_rows.append(target)
            after_values = _lnd_audit_values(
                row_id=target.id,
                entity_id=eid,
                deductee_id=target.deductee_id,
                deductee_name=str(normalized.get("deductee_name") or ""),
                pan=target.pan,
                financial_year=target.financial_year,
                certificate_number=target.certificate_number,
                validation_status=target.validation_status,
                validity_status=target.validity_status,
                remarks=target.remarks or "",
            )
            _log_audit_event(
                db,
                eid,
                event_type="lower_no_deduction_update",
                actor=actor,
                module="masters",
                entity_type="lower_no_deduction_master",
                entity_key=f"LND-{target.id}",
                status="updated",
                details={"area": "lower_no_deduction", "entity_id": eid},
                before_values=before_values,
                after_values=after_values,
            )
            updated += 1
            continue

        if row_key in existing_by_key:
            failures.append(
                {
                    "row_number": idx,
                    "errors": ["Duplicate entry for same PAN + Financial Year + Certificate Number"],
                    "row": row_dict,
                }
            )
            continue

        new_row = LowerNoDeduction(
            entity_id=eid,
            deductee_id=int(normalized["deductee_id"]),
            pan=str(normalized["pan"]),
            financial_year=str(normalized["financial_year"]),
            certificate_number=str(normalized["certificate_number"]),
            validation_status=_normalize_lnd_validation_status(normalized.get("validation_status")),
            validity_status=str(normalized.get("validity_status") or "unknown"),
            remarks=str(normalized.get("remarks") or ""),
            created_by=actor,
            updated_by=actor,
        )
        db.add(new_row)
        db.flush()
        existing_by_key[row_key] = new_row
        saved_rows.append(new_row)
        _log_audit_event(
            db,
            eid,
            event_type="lower_no_deduction_create",
            actor=actor,
            module="masters",
            entity_type="lower_no_deduction_master",
            entity_key=f"LND-{new_row.id}",
            status="created",
            details={"area": "lower_no_deduction", "entity_id": eid},
            before_values={},
            after_values=_lnd_audit_values(
                row_id=new_row.id,
                entity_id=eid,
                deductee_id=new_row.deductee_id,
                deductee_name=str(normalized.get("deductee_name") or ""),
                pan=new_row.pan,
                financial_year=new_row.financial_year,
                certificate_number=new_row.certificate_number,
                validation_status=new_row.validation_status,
                validity_status=new_row.validity_status,
                remarks=new_row.remarks or "",
            ),
        )
        created += 1

    db.commit()
    deductee_lookup_after = _build_deductee_lookup(db, eid)
    return {
        "entity_id": eid,
        "success": len(failures) == 0,
        "created": created,
        "updated": updated,
        "saved": created + updated,
        "failed": len(failures),
        "errors": failures,
        "rows": [_serialize_lnd_row(row, deductee_lookup=deductee_lookup_after) for row in saved_rows],
    }


@router.get("/lower-no-deduction/export-template")
@router.get("/lower-no-deduction/template")
def export_lower_no_deduction_template(
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    eid = _resolve_entity_scope(company_id, entity_id)
    deductee_rows = _list_records(db, eid, "deductee_master")
    dedup: dict[str, dict[str, str]] = {}
    for row in deductee_rows:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        payload = row.payload or {}
        name = str(
            payload.get("name")
            or payload.get("deductee_name")
            or payload.get("deducteeName")
            or ""
        ).strip()
        pan = _normalize_pan(
            payload.get("pan")
            or payload.get("PAN")
            or payload.get("Pan")
        )
        if not name or not pan:
            continue
        dedup[pan] = {"name": name, "pan": pan}

    wb = Workbook()
    ws = wb.active
    ws.title = "LowerNoDeduction"
    ws.append(LOWER_NO_DEDUCTION_TEMPLATE_HEADERS)
    for cell in ws[1]:
        cell.font = cell.font.copy(bold=True)
    for item in sorted(dedup.values(), key=lambda x: (x["name"].lower(), x["pan"])):
        ws.append([item["name"], item["pan"], "", ""])

    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=lower_no_deduction_template.xlsx"},
    )


@router.post("/lower-no-deduction/upload")
@router.post("/lower-no-deduction/upload-preview")
async def upload_lower_no_deduction(
    entity_id: int,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _require_lower_no_deduction_write_access(user)
    eid = _resolve_entity_scope(company_id, entity_id)
    file_name = str(file.filename or "").strip()
    if not file_name.lower().endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Only .xlsx files are supported")

    raw = await file.read()
    try:
        workbook = load_workbook(filename=BytesIO(raw), read_only=True, data_only=True)
        worksheet = workbook.active
        sheet_rows = list(worksheet.iter_rows(values_only=True))
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Unable to process uploaded Excel file: {exc}") from exc
    if not sheet_rows:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    headers = [str(value or "").strip() for value in sheet_rows[0]]
    if headers != LOWER_NO_DEDUCTION_TEMPLATE_HEADERS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Invalid file structure. "
                f"Expected headers exactly: {', '.join(LOWER_NO_DEDUCTION_TEMPLATE_HEADERS)}"
            ),
        )

    deductee_lookup = _build_deductee_lookup(db, eid)
    existing_rows = db.query(LowerNoDeduction).filter(LowerNoDeduction.entity_id == eid).all()
    existing_keys = {
        (
            _normalize_pan(row.pan),
            str(row.financial_year or "").strip(),
            str(row.certificate_number or "").strip().lower(),
        )
        for row in existing_rows
    }

    seen_upload_keys: set[tuple[str, str, str]] = set()
    preview_rows: list[dict[str, Any]] = []
    valid_rows: list[dict[str, Any]] = []
    invalid_rows: list[dict[str, Any]] = []

    for index, raw_row in enumerate(sheet_rows[1:], start=2):
        if not any(raw_row):
            continue
        source_row = {
            "Deductee Name": raw_row[0] if len(raw_row) > 0 else "",
            "PAN": raw_row[1] if len(raw_row) > 1 else "",
            "Financial Year": raw_row[2] if len(raw_row) > 2 else "",
            "Certificate Number": raw_row[3] if len(raw_row) > 3 else "",
        }
        normalized, row_errors = _normalize_lnd_row_payload(source_row, deductee_lookup=deductee_lookup)
        row_key = (
            _normalize_pan(normalized.get("pan")),
            str(normalized.get("financial_year") or "").strip(),
            str(normalized.get("certificate_number") or "").strip().lower(),
        )
        if row_key in seen_upload_keys:
            row_errors.append("Duplicate row in upload")
        else:
            seen_upload_keys.add(row_key)
        if row_key in existing_keys:
            row_errors.append("Duplicate entry already exists in database")

        preview = {
            "row_number": index,
            "status": "invalid" if row_errors else "valid",
            "deductee_id": int(normalized.get("deductee_id") or 0),
            "deductee_name": str(normalized.get("deductee_name") or ""),
            "pan": str(normalized.get("pan") or ""),
            "financial_year": str(normalized.get("financial_year") or ""),
            "certificate_number": str(normalized.get("certificate_number") or ""),
            "validity_status": str(normalized.get("validity_status") or "unknown"),
            "validation_status": "invalid" if row_errors else "pending",
            "remarks": "; ".join(row_errors) if row_errors else str(normalized.get("remarks") or ""),
            "errors": row_errors,
        }
        preview_rows.append(preview)
        if row_errors:
            invalid_rows.append(preview)
        else:
            valid_rows.append(preview)

    return {
        "entity_id": eid,
        "file_name": file_name,
        "total_rows": len(preview_rows),
        "valid_rows": len(valid_rows),
        "invalid_rows": len(invalid_rows),
        "preview_rows": preview_rows,
        "valid": valid_rows,
        "invalid": invalid_rows,
    }


@router.post("/lower-no-deduction/validate")
def validate_lower_no_deduction(
    req: LowerNoDeductionBulkValidateRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _require_lower_no_deduction_write_access(user)
    eid = _resolve_entity_scope(company_id, req.entity_id)
    actor = _user_actor(user)
    query = db.query(LowerNoDeduction).filter(LowerNoDeduction.entity_id == eid)
    if req.row_ids:
        query = query.filter(LowerNoDeduction.id.in_(req.row_ids))
    rows = query.all()
    processed = 0
    skipped = 0
    for row in rows:
        fy = str(row.financial_year or "").strip()
        certificate_number = str(row.certificate_number or "").strip()
        if fy and certificate_number:
            before_values = _lnd_audit_values(
                row_id=row.id,
                entity_id=eid,
                deductee_id=row.deductee_id,
                deductee_name="",
                pan=row.pan,
                financial_year=row.financial_year,
                certificate_number=row.certificate_number,
                validation_status=row.validation_status,
                validity_status=row.validity_status,
                remarks=row.remarks or "",
            )
            row.validation_status = "processing"
            row.validity_status = _derive_lnd_validity_status(fy)
            row.remarks = "Ready for validation"
            row.updated_by = actor
            row.updated_at = datetime.utcnow()
            _log_audit_event(
                db,
                eid,
                event_type="lower_no_deduction_validate",
                actor=actor,
                module="masters",
                entity_type="lower_no_deduction_master",
                entity_key=f"LND-{row.id}",
                status="updated",
                details={"area": "lower_no_deduction", "entity_id": eid},
                before_values=before_values,
                after_values=_lnd_audit_values(
                    row_id=row.id,
                    entity_id=eid,
                    deductee_id=row.deductee_id,
                    deductee_name="",
                    pan=row.pan,
                    financial_year=row.financial_year,
                    certificate_number=row.certificate_number,
                    validation_status=row.validation_status,
                    validity_status=row.validity_status,
                    remarks=row.remarks or "",
                ),
            )
            processed += 1
        else:
            skipped += 1
    db.commit()
    traces_url = "https://traces.tdscpc.gov.in/auth/login/loginScreen"
    return {
        "entity_id": eid,
        "success": True,
        "processed": processed,
        "skipped": skipped,
        "message": f"Marked {processed} row(s) as ready for validation",
        "traces_url": traces_url,
    }


@router.post("/lower-no-deduction/bulk-validate")
def bulk_validate_lower_no_deduction(
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return validate_lower_no_deduction(
        req=LowerNoDeductionBulkValidateRequest(entity_id=entity_id, row_ids=[]),
        company_id=company_id,
        db=db,
        user=user,
    )


@router.delete("/lower-no-deduction/delete/{row_id}")
def delete_lower_no_deduction(
    row_id: int,
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _require_lower_no_deduction_write_access(user)
    eid = _resolve_entity_scope(company_id, entity_id)
    actor = _user_actor(user)
    row = (
        db.query(LowerNoDeduction)
        .filter(LowerNoDeduction.entity_id == eid, LowerNoDeduction.id == row_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lower/No deduction row not found")
    before_values = _lnd_audit_values(
        row_id=row.id,
        entity_id=eid,
        deductee_id=row.deductee_id,
        deductee_name="",
        pan=row.pan,
        financial_year=row.financial_year,
        certificate_number=row.certificate_number,
        validation_status=row.validation_status,
        validity_status=row.validity_status,
        remarks=row.remarks or "",
    )
    _log_audit_event(
        db,
        eid,
        event_type="lower_no_deduction_delete",
        actor=actor,
        module="masters",
        entity_type="lower_no_deduction_master",
        entity_key=f"LND-{row.id}",
        status="deleted",
        details={"area": "lower_no_deduction", "entity_id": eid},
        before_values=before_values,
        after_values={},
    )
    db.delete(row)
    db.commit()
    return {"success": True, "deleted_id": row_id}


def _log_audit_event(
    db: Session,
    company_id: int,
    event_type: str,
    actor: str,
    module: str,
    entity_type: str,
    entity_key: str,
    status: str,
    details: dict[str, Any],
    before_values: dict[str, Any] = {},
    after_values: dict[str, Any] = {},
) -> None:
    db.add(
        TdsAuditEvent(
            company_id=company_id,
            event_type=event_type,
            module=module,
            actor=actor,
            entity_type=entity_type,
            entity_key=entity_key,
            status=status,
            details=details,
            before_values=before_values,
            after_values=after_values,
        )
    )


@router.post("/records/upsert")
def upsert_record(company_id: int, data: TdsUpsert, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    row = _upsert_record(db, cid, data)
    db.commit()
    db.refresh(row)
    return {"detail": "Saved", "record": _serialize_record(row)}


@router.post("/consolidation/upload")
def consolidation_upload(company_id: int, req: BulkUploadRequest, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    mapped_type = {
        "books": "transaction",
        "tds_payable": "ledger_entry",
        "traces_conso": "traces",
        "challan": "challan",
    }[req.upload_type]
    actor = "system_upload"
    challan_auto_created = 0
    challan_auto_updated = 0

    processed = 0
    for idx, row in enumerate(req.rows, start=1):
        payload = dict(row)
        key = str(payload.get("id") or payload.get("voucher_no") or payload.get("challan_no") or f"{req.upload_type}-{idx}")

        if req.upload_type == "books":
            if not payload.get("section") and payload.get("mapped_section"):
                payload["section"] = payload.get("mapped_section")
            traces_match = _find_record(db, cid, "traces", key)
            if traces_match:
                payload["traces_tds"] = _safe_float((traces_match.payload or {}).get("traces_tds"), _safe_float((traces_match.payload or {}).get("amount")))
        elif req.upload_type == "traces_conso":
            payload["traces_tds"] = _safe_float(payload.get("traces_tds"), _safe_float(payload.get("amount")))

        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type=mapped_type,
                record_key=key,
                payload=payload,
                amount=_safe_float(payload.get("amount")),
                notes=f"Uploaded via {req.upload_type}",
            ),
        )
        if req.upload_type == "traces_conso":
            result = _sync_challan_from_traces(db, cid, payload, actor)
            if result == "created":
                challan_auto_created += 1
            elif result == "updated":
                challan_auto_updated += 1
        processed += 1

    db.commit()
    return {
        "detail": "Upload consolidated",
        "upload_type": req.upload_type,
        "rows_processed": processed,
        "challan_auto_created": challan_auto_created,
        "challan_auto_updated": challan_auto_updated,
    }


@router.post("/mapping/override-section")
def override_section(company_id: int, req: SectionOverrideRequest, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    tx = _find_record(db, cid, "transaction", req.transaction_key)
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found")
    if tx.locked:
        raise HTTPException(status_code=409, detail="Transaction is locked")
    section = str(req.section or "").strip().upper()
    if not section:
        raise HTTPException(status_code=400, detail="Section is required")
    payload = tx.payload or {}
    before_values = {"section": payload.get("section")}
    actor = _user_actor(user)
    payload = {**payload, "section": section, "manual_section": section}
    payload = _append_mapping_audit(
        payload,
        "manual_override",
        actor,
        {"transaction_key": tx.record_key, "section": section},
    )
    tx.payload = payload
    _log_audit_event(
        db,
        cid,
        event_type="manual_override",
        actor=actor,
        module="mapping",
        entity_type="transaction",
        entity_key=tx.record_key,
        status="applied",
        details={"override_type": "section"},
        before_values=before_values,
        after_values={"section": section},
    )
    db.commit()
    return {"detail": "Section override saved", "transaction": req.transaction_key, "section": section}


@router.get("/mapping/transactions")
def list_section_mapping_transactions(
    company_id: int,
    unmapped_only: bool = False,
    multi_only: bool = False,
    overridden_only: bool = False,
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _section_mapping_snapshot(
        db,
        cid,
        {
            "unmapped_only": unmapped_only,
            "multi_only": multi_only,
            "overridden_only": overridden_only,
            "vendor": vendor or "",
            "pan": pan or "",
            "section": section or "",
        },
    )


@router.post("/mapping/auto-apply")
def auto_apply_section_mapping(
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    applicability = _list_records(db, cid, "applicability_master")
    transactions = _list_records(db, cid, "transaction")
    category_rules, _ = _build_section_rule_index(applicability)
    updated = 0
    multi_cases = 0
    actor = _user_actor(user)

    for tx in transactions:
        payload = tx.payload or {}
        if str(payload.get("manual_section") or "").strip():
            continue
        category = str(payload.get("expense_category") or "").strip()
        sections = category_rules.get(_normalize_key(category), [])
        if len(sections) > 1:
            multi_cases += 1
            continue
        if len(sections) == 1:
            mapped = sections[0]
            if str(payload.get("section") or "").strip().upper() == mapped:
                continue
            next_payload = {**payload, "mapped_section": mapped, "section": mapped}
            next_payload = _append_mapping_audit(
                next_payload,
                "auto_mapping",
                actor,
                {"transaction_key": tx.record_key, "expense_category": category, "mapped_section": mapped},
            )
            tx.payload = next_payload
            updated += 1

    db.commit()
    snapshot = _section_mapping_snapshot(db, cid)
    return {
        "detail": "Auto mapping completed",
        "auto_mapped": updated,
        "multi_section_cases": multi_cases,
        "summary": snapshot.get("summary"),
    }


@router.post("/mapping/assign-bulk")
def bulk_assign_section(
    company_id: int,
    req: SectionBulkAssignRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    keys = [str(x).strip() for x in req.transaction_keys if str(x).strip()]
    if not keys:
        raise HTTPException(status_code=400, detail="At least one transaction must be selected")
    section = str(req.section or "").strip().upper()
    if not section:
        raise HTTPException(status_code=400, detail="Section is required")
    actor = _user_actor(user)
    updated = 0
    missing: list[str] = []
    for tx_key in keys:
        tx = _find_record(db, cid, "transaction", tx_key)
        if not tx:
            missing.append(tx_key)
            continue
        if tx.locked:
            continue
        payload = tx.payload or {}
        payload = {**payload, "section": section, "manual_section": section}
        payload = _append_mapping_audit(
            payload,
            "bulk_manual_override",
            actor,
            {"transaction_key": tx.record_key, "section": section},
        )
        tx.payload = payload
        updated += 1
    db.commit()
    return {"detail": "Bulk section assignment completed", "updated": updated, "missing_transactions": missing}


@router.post("/compute/run")
def compute_tds(company_id: int, req: ComputeRequest, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_mode = _normalize_compute_source_mode(req.source_mode)
    source_record_type = _compute_source_record_type(source_mode)
    tx_keys = {x.strip() for x in req.transaction_keys if str(x).strip()}
    result = _compute_transactions(db, cid, req.tolerance, req.round_off, tx_keys if tx_keys else None, source_mode=source_mode)
    _log_audit_event(
        db,
        cid,
        event_type="computation_run",
        actor=_user_actor(user),
        module="computation",
        entity_type=source_record_type,
        entity_key="all" if not tx_keys else (next(iter(tx_keys)) if len(tx_keys) == 1 else f"bulk:{len(tx_keys)}"),
        status="completed",
        details={"tolerance": req.tolerance, "round_off": req.round_off, "transaction_count": result.get("count", 0), "source_mode": source_mode},
    )
    db.commit()
    return {"detail": "TDS computation completed", "source_mode": source_mode, **result}


def _collect_computed_transactions(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode = "transaction",
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    threshold_status: str | None = None,
    computation_status: str | None = None,
    financial_year: str | None = None,
    nature_of_transaction: str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    return _collect_computed_transactions_extended(
        db=db,
        company_id=company_id,
        source_mode=source_mode,
        vendor=vendor,
        pan=pan,
        section=section,
        threshold_status=threshold_status,
        computation_status=computation_status,
        financial_year=financial_year,
        nature_of_transaction=nature_of_transaction,
    )


def _build_applicability_rule_payload_lookup(db: Session, company_id: int) -> dict[str, dict[str, Any]]:
    lookup: dict[str, dict[str, Any]] = {}
    for rule in _list_records(db, company_id, "applicability_master"):
        if str(rule.status or "").strip().lower() == "deleted":
            continue
        record_key = str(rule.record_key or "").strip()
        if not record_key:
            continue
        lookup[record_key] = dict(rule.payload or {})
    return lookup


def _serialize_computed_transaction_row(
    row: TdsRecord,
    deductee_person_by_pan: dict[str, str] | None = None,
    applicability_rules_by_key: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    payload = dict(row.payload or {})
    audit = payload.get("computation_audit") or {}
    resolved_fy = str(payload.get("financial_year") or payload.get("accounting_fy") or payload.get("invoice_fy") or "").strip()
    if not resolved_fy:
        resolved_fy = _fy_from_date(payload.get("accounting_date")) or _fy_from_date(payload.get("invoice_date")) or ""

    uploaded_nature = str(
        payload.get("nature_of_transaction_uploaded")
        or payload.get("uploaded_nature_of_transaction")
        or payload.get("nature_of_transaction_raw")
        or payload.get("nature_of_transaction")
        or audit.get("nature_of_transaction_uploaded")
        or ""
    ).strip()
    derived_nature = str(
        payload.get("nature_of_transaction_derived")
        or payload.get("derived_nature_from_keyword")
        or audit.get("nature_of_transaction_derived")
        or payload.get("keyword_matched")
        or ""
    ).strip()
    resolved_nature = str(
        payload.get("nature_of_transaction")
        or audit.get("nature_of_transaction_resolved")
        or uploaded_nature
        or derived_nature
    ).strip()

    calculated_tds = _safe_float(payload.get("tds_amount"), _safe_float(payload.get("calculated_tds")))
    threshold_value = _safe_float(
        payload.get("single_transaction_threshold"),
        _safe_float(payload.get("transaction_threshold"), _safe_float(payload.get("threshold"))),
    )
    aggregate_threshold = _safe_float(
        payload.get("aggregate_threshold"),
        _safe_float(payload.get("pan_threshold")),
    )
    threshold_considered = _safe_float(payload.get("threshold_considered"), max(threshold_value, aggregate_threshold))
    final_status = str(payload.get("final_status") or "pending").strip().lower()
    review_status = str(payload.get("review_status") or "").strip().lower()
    computation_status = str(payload.get("computation_status") or final_status or "pending").strip().lower()
    status = review_status if review_status in {"approved", "rejected", "deleted"} else final_status
    raw_tds_applicable = payload.get("tds_applicable")
    if raw_tds_applicable is None:
        tds_applicable = calculated_tds > 0
    else:
        tds_applicable = _as_bool(raw_tds_applicable, calculated_tds > 0)

    errors = list(audit.get("validation_errors") or [])
    warnings = list(audit.get("warnings") or [])
    audit_validation_checks = audit.get("validation_checks") if isinstance(audit.get("validation_checks"), dict) else {}
    exception_reason = str(payload.get("exception_reason") or "").strip()
    if not exception_reason:
        if any(str(err).strip().lower() == "keyword not matched" for err in errors):
            exception_reason = "Keyword Not Matched"
        elif any(str(err).strip().lower() in {"tds rule not found", "applicability rule not found"} for err in errors):
            exception_reason = "TDS Rule Not Found"
        elif errors:
            exception_reason = str(errors[0])
        elif computation_status == "skipped" and not bool(tds_applicable):
            exception_reason = "Threshold not exceeded"

    remarks = str(payload.get("remarks") or "").strip()
    if not remarks:
        remarks = "; ".join([x for x in [*errors, *warnings] if str(x).strip()])

    transaction_date = _normalize_ymd_date(
        payload.get("accounting_date")
        or payload.get("invoice_date")
        or payload.get("payment_date")
        or payload.get("tds_deducted_date")
        or payload.get("deduction_date")
    )

    source_excluded = {
        "record_key",
        "status",
        "transaction_id",
        "vendor_key",
        "vendor_pan",
        "section",
        "financial_year",
        "deductee_name",
        "nature_of_transaction_uploaded",
        "nature_of_transaction_derived",
        "nature_of_transaction",
        "keyword_matched",
        "keyword_rule_key",
        "applicability_rule_key",
        "applicability_rule_section_no",
        "applicability_rule_section",
        "applicability_rule_financial_year",
        "tds_rule_check",
        "person_type_used",
        "residential_status_used",
        "deductee_type_used",
        "deductee_residential_status_used",
        "pan_status",
        "threshold_status",
        "threshold_considered",
        "transaction_threshold",
        "pan_threshold",
        "single_transaction_threshold",
        "aggregate_threshold",
        "single_threshold_status",
        "aggregate_threshold_status",
        "aggregate_bucket",
        "aggregate_nature_bucket",
        "aggregate_expense_bucket",
        "aggregate_total_for_pan_nature",
        "aggregate_transaction_value",
        "aggregate_running_total_before",
        "aggregate_running_total_after",
        "aggregate_threshold_crossed_before",
        "aggregate_threshold_crossed_after",
        "aggregate_breach_applied_on_cumulative",
        "aggregate_candidate_for_threshold_tracking",
        "aggregate_tracking_excluded",
        "aggregate_previous_unapplied_before",
        "aggregate_previous_unapplied_after",
        "tds_applicable",
        "applied_rate",
        "computed_reason",
        "computed_amount",
        "taxable_amount",
        "base_tds_amount",
        "surcharge_rate",
        "surcharge_amount",
        "cess_rate",
        "cess_amount",
        "tds_amount",
        "calculated_tds",
        "final_status",
        "computation_status",
        "review_status",
        "exception_reason",
        "remarks",
        "special_flags",
        "variance_books_vs_calc",
        "variance_books_vs_traces",
        "variance_traces_vs_calc",
        "variance",
        "variance_flag",
        "tolerance",
        "round_off",
        "computation_audit",
        "last_computed_at",
        "manual_override",
        "manual_override_rate",
        "mapping_audit",
        "approval_audit",
        "challan_audit",
        "source_columns",
        "data_ingestion_upload_id",
        "data_ingestion_batch",
        "data_ingestion_source",
        "data_ingestion_file_name",
        "data_ingestion_book",
        "ingested_at",
        "computation_run_count",
        "is_recomputed",
    }
    source_data: dict[str, Any] = {}
    for key, value in payload.items():
        key_text = str(key or "").strip()
        if not key_text or key_text.startswith("__"):
            continue
        if key_text in source_excluded:
            continue
        if isinstance(value, (dict, list, tuple, set)):
            continue
        source_data[key_text] = _json_safe(value)

    source_columns_from_payload = payload.get("source_columns")
    source_columns: list[str] = []
    if isinstance(source_columns_from_payload, list):
        source_columns = [str(x).strip() for x in source_columns_from_payload if str(x).strip()]
    # Preserve ingestion/header order for source columns instead of sorting.
    if not source_columns:
        source_columns = list(source_data.keys())
    else:
        for key in source_data.keys():
            if key not in source_columns:
                source_columns.append(key)

    data_ingestion_batch = str(payload.get("data_ingestion_batch") or payload.get("data_ingestion_upload_id") or "").strip()
    data_ingestion_book = str(payload.get("data_ingestion_book") or payload.get("data_ingestion_file_name") or "").strip()
    amount_payload = dict(payload)
    amount_payload.pop("computed_amount", None)
    amount_payload.pop("taxable_amount", None)
    transaction_amount = resolve_taxable_base_amount(
        amount_payload,
        _safe_float(payload.get("taxable_value"), _safe_float(payload.get("amount"), 0.0)),
    )

    transaction_pan = _normalize_pan(payload.get("party_pan") or payload.get("vendor_pan") or payload.get("pan"))
    master_person_type = ""
    if deductee_person_by_pan is not None and transaction_pan:
        master_person_type = str(deductee_person_by_pan.get(transaction_pan) or "").strip()
    resolved_person_type = (
        master_person_type
        if deductee_person_by_pan is not None
        else str(payload.get("person_type_used") or payload.get("deductee_type_used") or "")
    )
    rule_key = str(payload.get("applicability_rule_key") or audit.get("applicability_rule_key") or "").strip()
    rule_payload = (
        dict(applicability_rules_by_key.get(rule_key) or {})
        if rule_key and isinstance(applicability_rules_by_key, dict)
        else {}
    )

    rule_section_no_value = _pick_payload_value(
        payload,
        ["applicability_rule_section_no", "rule_section_no", "tds_rule_section_no", "applicable_rule_section_no"],
        "",
    )
    if not _has_value(rule_section_no_value):
        rule_section_no_value = _pick_payload_value(
            rule_payload,
            ["section_code", "section_number", "sectionNumber", "section_no", "section no", "tds_section", "section"],
            rule_key,
        )
    rule_section_no = str(rule_section_no_value or "").strip()

    rule_section_value = _pick_payload_value(
        payload,
        ["applicability_rule_section", "rule_section", "tds_rule_section", "applicable_rule_section"],
        "",
    )
    if not _has_value(rule_section_value):
        rule_section_value = _pick_payload_value(
            rule_payload,
            [
                "section_name",
                "sectionName",
                "section_title",
                "sectionTitle",
                "section_description",
                "sectionDescription",
                "nature_of_transaction",
                "natureOfTransaction",
                "transaction_nature",
                "nature",
            ],
            "",
        )
    rule_section = str(rule_section_value or "").strip()

    rule_fy_value = _pick_payload_value(
        payload,
        ["applicability_rule_financial_year", "rule_financial_year", "rule_fy", "tds_rule_fy"],
        "",
    )
    if not _has_value(rule_fy_value):
        rule_fy_value = _pick_payload_value(
            rule_payload,
            ["financial_year", "financialYear", "fy", "applicability_fy", "applicable_fy"],
            resolved_fy,
        )
    rule_financial_year = str(rule_fy_value or "").strip()
    transaction_id, transaction_identity = _compose_transaction_identity(payload, fallback=row.record_key)
    edox_id = str(_payload_find_value(payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip()
    identity_party_name = str(
        _payload_find_value(
            payload,
            [
                "party_ledger_name",
                "Party Ledger Name",
                "party_name",
                "party name",
                "Party name",
                "against_ledger",
                "Against Ledger",
                "against ledger",
                "particulars",
                "Particulars",
                "partname/A/c name",
                "A/c name",
            ],
            transaction_identity["party_name"],
        )
        or transaction_identity["party_name"]
        or ""
    ).strip()
    identity_party_pan = _normalize_pan(payload.get("party_pan")) or transaction_pan

    return {
        "transaction": row.record_key,
        "transaction_id": str(payload.get("transaction_id") or transaction_id or row.record_key),
        "branch": str(_payload_find_value(payload, ["branch", "Branch", "branch_name", "Branch Name"], "") or "").strip(),
        "edox_id": edox_id,
        "accounting_date": transaction_identity["accounting_date"],
        "vch_typ": transaction_identity["vch_typ"],
        "voucher_no": transaction_identity["voucher_no"] or str(payload.get("voucher_no") or ""),
        "ref_type": str(_payload_find_value(payload, ["ref_type", "Ref type", "Ref Type", "reference_type", "reference type"], "") or "").strip(),
        "ref_data": str(_payload_find_value(payload, ["ref_data", "Ref date", "Ref Date", "ref_date", "reference_date", "reference date"], "") or "").strip(),
        "ref_no": str(_payload_find_value(payload, ["ref_no", "Ref no", "Ref No"], "") or "").strip(),
        "ledger_name": str(payload.get("ledger_name") or payload.get("books_ledger_name") or "").strip(),
        "party_name": identity_party_name,
        "party_pan": identity_party_pan,
        "party_gstin": str(payload.get("party_gstin") or payload.get("vendor_gstin") or payload.get("gstin") or "").strip().upper(),
        "party_tan": str(payload.get("party_tan") or payload.get("vendor_tan") or payload.get("tan") or "").strip().upper(),
        "coa_matched_ledger_name": str(payload.get("coa_matched_ledger_name") or "").strip(),
        "vendor": str(payload.get("vendor_key") or payload.get("vendor_code") or payload.get("vendor_name") or ""),
        "deductee_name": str(payload.get("deductee_name") or identity_party_name or ""),
        "pan": identity_party_pan or transaction_pan,
        "uploaded_nature_of_transaction": uploaded_nature,
        "derived_nature_from_keyword": derived_nature,
        "nature_of_transaction": resolved_nature,
        "section": str(payload.get("section") or "UNMAPPED"),
        "person_type": resolved_person_type,
        "residential_status": str(payload.get("residential_status_used") or payload.get("deductee_residential_status_used") or ""),
        "amount": transaction_amount,
        "threshold": threshold_value,
        "single_transaction_threshold": threshold_value,
        "aggregate_threshold": aggregate_threshold,
        "single_threshold_status": str(payload.get("single_threshold_status") or ("passed" if _as_bool(audit.get("transaction_threshold_passed"), False) else "not_passed")),
        "aggregate_threshold_status": str(payload.get("aggregate_threshold_status") or ("passed" if _as_bool(audit.get("pan_threshold_passed"), False) else "not_passed")),
        "aggregate_bucket": str(payload.get("aggregate_bucket") or audit.get("aggregate_bucket") or ""),
        "aggregate_nature_bucket": str(payload.get("aggregate_nature_bucket") or audit.get("aggregate_nature_bucket") or ""),
        "aggregate_expense_bucket": str(payload.get("aggregate_expense_bucket") or audit.get("aggregate_expense_bucket") or ""),
        "threshold_considered": threshold_considered,
        "threshold_status": str(payload.get("threshold_status") or "not_passed"),
        "aggregate_total_for_pan_nature": _safe_float(payload.get("aggregate_total_for_pan_nature")),
        "aggregate_transaction_value": _safe_float(payload.get("aggregate_transaction_value"), _safe_float(payload.get("aggregate_total_for_pan_nature"))),
        "aggregate_running_total_before": _safe_float(payload.get("aggregate_running_total_before"), _safe_float(audit.get("aggregate_running_total_before"))),
        "aggregate_running_total_after": _safe_float(payload.get("aggregate_running_total_after"), _safe_float(audit.get("aggregate_running_total_after"))),
        "aggregate_threshold_crossed_before": _as_bool(payload.get("aggregate_threshold_crossed_before"), _as_bool(audit.get("aggregate_threshold_crossed_before"), False)),
        "aggregate_threshold_crossed_after": _as_bool(payload.get("aggregate_threshold_crossed_after"), _as_bool(audit.get("aggregate_threshold_crossed_after"), False)),
        "aggregate_breach_applied_on_cumulative": _as_bool(payload.get("aggregate_breach_applied_on_cumulative"), _as_bool(audit.get("aggregate_breach_applied_on_cumulative"), False)),
        "aggregate_previous_unapplied_before": _safe_float(payload.get("aggregate_previous_unapplied_before"), _safe_float(audit.get("aggregate_previous_unapplied_before"))),
        "aggregate_previous_unapplied_after": _safe_float(payload.get("aggregate_previous_unapplied_after"), _safe_float(audit.get("aggregate_previous_unapplied_after"))),
        "applied_rate": _safe_float(payload.get("applied_rate")),
        "tds_applicable": bool(tds_applicable),
        "base_tds_amount": _safe_float(payload.get("base_tds_amount")),
        "surcharge_rate": _safe_float(payload.get("surcharge_rate")),
        "surcharge_amount": _safe_float(payload.get("surcharge_amount")),
        "cess_rate": _safe_float(payload.get("cess_rate")),
        "cess_amount": _safe_float(payload.get("cess_amount")),
        "tds_deducted_date": _normalize_ymd_date(payload.get("tds_deducted_date") or payload.get("deduction_date")),
        "tds_amount": calculated_tds,
        "computed_amount": _safe_float(payload.get("computed_amount"), _safe_float(payload.get("taxable_amount"))),
        "taxable_amount": _safe_float(_payload_find_value(payload, ["taxable_amount", "Taxable amount"], 0)),
        "books_tds": _safe_float(_payload_find_value(payload, ["tds_deduction", "TDS Deduction"], 0)),
        "variance": _safe_float(payload.get("variance"), _safe_float(payload.get("variance_books_vs_calc"))),
        "financial_year": resolved_fy,
        "transaction_date": transaction_date,
        "keyword_matched": str(payload.get("keyword_matched") or audit.get("keyword_matched") or ""),
        "keyword_rule_key": str(payload.get("keyword_rule_key") or audit.get("keyword_rule_key") or ""),
        "applicability_rule_key": rule_key,
        "applicability_rule_section_no": rule_section_no,
        "applicability_rule_section": rule_section,
        "applicability_rule_financial_year": rule_financial_year,
        "tds_rule_check": _as_bool(payload.get("tds_rule_check"), _as_bool(audit_validation_checks.get("tds_rule"), False)),
        "special_flags": payload.get("special_flags") or [],
        "review_status": review_status or "pending_review",
        "final_status": final_status,
        "computation_status": computation_status,
        "status": status,
        "exception_reason": exception_reason,
        "remarks": remarks,
        "errors": errors,
        "warnings": warnings,
        "audit": audit,
        "record_status": str(row.status or "active"),
        "data_ingestion_batch": data_ingestion_batch,
        "data_ingestion_book": data_ingestion_book,
        "source_data": source_data,
        "source_columns": source_columns,
        "computation_run_count": int(_safe_float(payload.get("computation_run_count"), 0)),
        "is_recomputed": _as_bool(payload.get("is_recomputed"), _safe_float(payload.get("computation_run_count"), 0) > 1),
        "updated_at": row.updated_at.isoformat() if row.updated_at else "",
    }


def _parse_bool_filter(value: str | None) -> bool | None:
    if value is None:
        return None
    text = str(value).strip().lower()
    if not text:
        return None
    if text in {"true", "1", "yes", "y", "applicable"}:
        return True
    if text in {"false", "0", "no", "n", "non_applicable", "non-applicable"}:
        return False
    return None


def _normalize_compute_source_mode(value: str | None) -> ComputeSourceMode:
    return "ledger" if str(value or "").strip().lower() == "ledger" else "transaction"


def _compute_source_record_type(source_mode: ComputeSourceMode) -> str:
    return "ledger_entry" if source_mode == "ledger" else "transaction"


def _ledger_compute_voucher_status_by_key(db: Session, company_id: int) -> dict[str, str]:
    status_by_key: dict[str, str] = {}
    for canonical_key, default_item in _derive_ledger_voucher_mapping_defaults(db, company_id).items():
        status_by_key[_normalize_key(canonical_key)] = str(default_item.get("tds_computation_status") or "include").strip().lower() or "include"

    for row in _list_records(db, company_id, "ledger_voucher_mapping"):
        if str(row.status or "").strip().lower() == "deleted":
            continue
        normalized = _normalize_ledger_voucher_mapping_payload(dict(row.payload or {}))
        row_fy = _coerce_financial_year_label(normalized.get("financial_year"))
        record_key = _ledger_voucher_mapping_record_key(
            normalized.get("branch"),
            normalized.get("voucher_type"),
            row_fy,
        )
        if not record_key:
            continue
        status_by_key[_normalize_key(record_key)] = str(normalized.get("tds_computation_status") or "include").strip().lower() or "include"
    return status_by_key


def _is_ledger_row_included_for_compute(row: TdsRecord, voucher_status_by_key: dict[str, str]) -> bool:
    if str(row.status or "").strip().lower() == "deleted":
        return False
    payload = dict(row.payload or {})
    if _normalize_key(payload.get("status")) == "ignored" or _normalize_key(row.status) == "ignored":
        return False
    _, identity = _resolve_ledger_record_key(payload, fallback=str(row.record_key or "").strip())
    voucher_type = str(identity.get("voucher_type") or "").strip()
    if not voucher_type:
        return False
    row_fy = _resolve_payload_financial_year(payload)
    mapping_key = _ledger_voucher_mapping_record_key(identity.get("branch"), voucher_type, row_fy)
    legacy_mapping_key = _ledger_voucher_mapping_record_key(identity.get("branch"), voucher_type, "")
    mapping_status = str(voucher_status_by_key.get(_normalize_key(mapping_key), "") or "").strip().lower()
    if not mapping_status:
        mapping_status = str(voucher_status_by_key.get(_normalize_key(legacy_mapping_key), "include") or "include").strip().lower()
    return mapping_status != "exclude"


_LEDGER_TRANSACTION_LEDGER_BLOCK_CATEGORIES = {
    "advance_tax",
    "purchase_goods",
    "plant_machinery",
    "equipment",
    "building",
    "furniture",
    "land",
    "motor_vehicle",
    "purchase_other_fixed_asset",
    "sale_goods",
    "scrap_sale",
    "sale_other_fixed_asset",
    "salary",
    "expenses",
    "dividend",
    "investment",
}
_LEDGER_TRANSACTION_GST_CATEGORIES = {"gst_input", "gst_output", "gst_input_rcm", "gst_output_rcm"}
_LEDGER_TRANSACTION_PARTY_CATEGORIES = {
    "debtors_goods",
    "debtors_services",
    "debtors_fixed_asset",
    "creditors_goods",
    "creditors_expense",
    "creditors_fixed_asset",
    "salary_payable",
    "branch_control",
    "shareholders",
    "salary_advance",
    "secured_loan",
    "unsecured_loan",
}
_LEDGER_TRANSACTION_RESERVED_CATEGORIES = (
    _LEDGER_TRANSACTION_LEDGER_BLOCK_CATEGORIES
    | _LEDGER_TRANSACTION_GST_CATEGORIES
    | {"tds_payable", "tds_receivable", "cash_bank"}
    | _LEDGER_TRANSACTION_PARTY_CATEGORIES
)


def _ledger_transaction_first_level_edox_id(value: Any) -> str:
    text = str(value or "").strip().upper()
    match = re.fullmatch(r"EDOX#(\d+)(?:\..*)?", text)
    if match:
        return f"EDOX#{match.group(1)}"
    match = re.fullmatch(r"M[_-]?EDOX#(\d+)(?:\..*)?", text)
    if match:
        return f"M_EDOX#{match.group(1)}"
    return ""


def _ledger_transaction_scope_key(payload: dict[str, Any], fallback: str = "") -> str:
    _, identity = _resolve_ledger_record_key(payload, fallback=fallback)
    parts = [
        identity.get("branch"),
        identity.get("accounting_date"),
        identity.get("voucher_type"),
        identity.get("voucher_no"),
        _payload_find_value(payload, ["ref_type", "Ref type", "ref type"], ""),
        _payload_find_value(payload, ["ref_no", "Ref no", "ref no"], ""),
    ]
    return "||".join(_normalize_key(part) for part in parts)


def _ledger_transaction_category(payload: dict[str, Any]) -> str:
    explicit = _normalize_ledger_mapping_category(
        _payload_find_value(payload, ["ledger_mapping_category", "Ledger Mapping", "ledger mapping"], "")
    )
    if explicit:
        return explicit
    return _normalize_ledger_mapping_category(_classify_ledger_entry(payload))


def _ledger_transaction_ledger_name(payload: dict[str, Any]) -> str:
    return str(
        _payload_find_value(payload, ["books_ledger_name", "Books Ledger Name", "ledger_name", "ledger name", "Ledger name"], "")
        or ""
    ).strip()


def _ledger_transaction_signed_amount(payload: dict[str, Any]) -> float:
    debit = _safe_float(
        _payload_find_value(payload, ["debit_amount", "Debit amount", "Debit Amount", "dr_amount", "debit"], 0),
        0,
    )
    credit = _safe_float(
        _payload_find_value(payload, ["credit_amount", "Credit amount", "Credit Amount", "cr_amount", "credit"], 0),
        0,
    )
    net = debit - credit
    return 0.0 if abs(net) < 1e-9 else round(net, 2)


def _ledger_transaction_join_ledger_names(items: list[tuple[TdsRecord, dict[str, Any], str]]) -> str:
    labels: list[str] = []
    seen: set[str] = set()
    for _, payload, _ in items:
        label = _ledger_transaction_ledger_name(payload)
        key = _normalize_key(label)
        if not label or not key or key in seen:
            continue
        seen.add(key)
        labels.append(label)
    return ", ".join(labels)


def _ledger_transaction_sum_signed(items: list[tuple[TdsRecord, dict[str, Any], str]]) -> float | str:
    if not items:
        return ""
    total = round(sum(_ledger_transaction_signed_amount(payload) for _, payload, _ in items), 2)
    return "" if abs(total) < 1e-9 else total


def _ledger_transaction_amount_value(value: float | str) -> float:
    return _safe_float(value, 0) if str(value).strip() != "" else 0.0


def _derive_ledger_transaction_section_records(rows: list[TdsRecord]) -> list[TdsRecord]:
    if not rows:
        return []

    first_level_by_key: dict[str, str] = {}
    scope_ids: dict[str, set[str]] = {}
    prepared: list[tuple[TdsRecord, dict[str, Any], str, str]] = []
    for row in rows:
        payload = dict(row.payload or {})
        edox_id = str(_payload_find_value(payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip()
        first_level = _ledger_transaction_first_level_edox_id(edox_id)
        scope_key = _ledger_transaction_scope_key(payload, fallback=str(row.record_key or ""))
        if first_level:
            first_level_by_key[str(row.record_key)] = first_level
            if scope_key:
                scope_ids.setdefault(scope_key, set()).add(first_level)
        prepared.append((row, payload, first_level, scope_key))

    grouped: dict[str, list[tuple[TdsRecord, dict[str, Any], str]]] = {}
    for row, payload, first_level, scope_key in prepared:
        resolved_first_level = first_level
        if not resolved_first_level and scope_key:
            scoped = scope_ids.get(scope_key) or set()
            if len(scoped) == 1:
                resolved_first_level = next(iter(scoped))
        group_key = resolved_first_level or f"__ungrouped__{scope_key or row.record_key}"
        grouped.setdefault(group_key, []).append((row, payload, _ledger_transaction_category(payload)))

    out: list[TdsRecord] = []
    for group_key, bucket in grouped.items():
        if not bucket:
            continue
        representative, representative_payload, _ = bucket[0]
        first_level = "" if group_key.startswith("__ungrouped__") else group_key
        bucket_explicit_edox_ids: list[str] = []
        bucket_first_level_edox_ids: list[str] = []
        for _, payload, _ in bucket:
            explicit_edox = str(_payload_find_value(payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip()
            if not explicit_edox:
                continue
            bucket_explicit_edox_ids.append(explicit_edox)
            normalized_first_level = _ledger_transaction_first_level_edox_id(explicit_edox)
            if normalized_first_level:
                bucket_first_level_edox_ids.append(normalized_first_level)
        if not first_level and bucket_first_level_edox_ids:
            first_level = bucket_first_level_edox_ids[0]
        ledger_rows = [item for item in bucket if item[2] in _LEDGER_TRANSACTION_LEDGER_BLOCK_CATEGORIES]
        gst_rows = [item for item in bucket if item[2] in _LEDGER_TRANSACTION_GST_CATEGORIES]
        gst_input_rows = [item for item in bucket if item[2] == "gst_input"]
        gst_output_rows = [item for item in bucket if item[2] == "gst_output"]
        gst_input_rcm_rows = [item for item in bucket if item[2] == "gst_input_rcm"]
        gst_output_rcm_rows = [item for item in bucket if item[2] == "gst_output_rcm"]
        tds_payable_rows = [item for item in bucket if item[2] == "tds_payable"]
        party_rows = [item for item in bucket if item[2] in _LEDGER_TRANSACTION_PARTY_CATEGORIES]
        cash_bank_rows = [item for item in bucket if item[2] == "cash_bank"]
        tds_receivable_rows = [item for item in bucket if item[2] == "tds_receivable"]
        other_rows = [item for item in bucket if item[2] not in _LEDGER_TRANSACTION_RESERVED_CATEGORIES]

        taxable_amount = _ledger_transaction_sum_signed(ledger_rows)
        if str(taxable_amount).strip() == "":
            taxable_amount = round(
                _safe_float(
                    _payload_find_value(
                        representative_payload,
                        ["taxable_amount", "Taxable amount", "taxable_value", "Taxable value", "Taxable Value"],
                        0,
                    )
                ),
                2,
            )
            if abs(_safe_float(taxable_amount)) < 1e-9:
                taxable_amount = ""
        gst_input = _ledger_transaction_amount_value(_ledger_transaction_sum_signed(gst_input_rows))
        gst_output = _ledger_transaction_amount_value(_ledger_transaction_sum_signed(gst_output_rows))
        gst_input_rcm = _ledger_transaction_amount_value(_ledger_transaction_sum_signed(gst_input_rcm_rows))
        gst_output_rcm = _ledger_transaction_amount_value(_ledger_transaction_sum_signed(gst_output_rcm_rows))
        has_rcm = bool(gst_input_rcm_rows or gst_output_rcm_rows)
        gst_amount = round(gst_input_rcm - gst_output_rcm, 2) if has_rcm else round(gst_input + gst_output, 2)
        if abs(gst_amount) < 1e-9:
            gst_amount = round(
                _safe_float(
                    _payload_find_value(
                        representative_payload,
                        ["gst_amount", "GST amount", "GST Amount", "gst", "GST"],
                        0,
                    )
                ),
                2,
            )
        tds_deduction = _ledger_transaction_sum_signed(tds_payable_rows)
        party_name = _ledger_transaction_join_ledger_names(party_rows)
        if not party_name:
            party_name = str(
                _payload_find_value(
                    representative_payload,
                    [
                        "party_ledger_name",
                        "Party Ledger Name",
                        "party_name",
                        "party name",
                        "Party name",
                        "against_ledger",
                        "Against Ledger",
                        "against ledger",
                        "particulars",
                        "Particulars",
                        "partname/A/c name",
                        "A/c name",
                    ],
                    "",
                )
                or ""
            ).strip()
        ledger_name = _ledger_transaction_join_ledger_names(ledger_rows)

        debit_total = round(
            sum(max(0.0, _safe_float(_payload_find_value(payload, ["debit_amount", "Debit amount", "Debit Amount"], 0))) for _, payload, _ in bucket),
            2,
        )
        credit_total = round(
            sum(max(0.0, _safe_float(_payload_find_value(payload, ["credit_amount", "Credit amount", "Credit Amount"], 0))) for _, payload, _ in bucket),
            2,
        )
        source_record_keys = [str(row.record_key or "").strip() for row, _, _ in bucket if str(row.record_key or "").strip()]
        representative.payload = {
            **representative_payload,
            "branch": str(_payload_find_value(representative_payload, ["branch", "Branch", "branch_name", "Branch Name"], "") or "").strip(),
            "edox_id": first_level
            or (bucket_explicit_edox_ids[0] if bucket_explicit_edox_ids else "")
            or str(_payload_find_value(representative_payload, ["edox_id", "EDOX ID", "edox id", "edoxid"], "") or "").strip(),
            "ref_type": str(_payload_find_value(representative_payload, ["ref_type", "Ref type", "Ref Type"], "") or "").strip(),
            "ref_data": str(_payload_find_value(representative_payload, ["ref_data", "Ref date", "Ref Date", "ref_date", "reference_date", "reference date"], "") or "").strip(),
            "ref_no": str(_payload_find_value(representative_payload, ["ref_no", "Ref no", "Ref No"], "") or "").strip(),
            "books_ledger_name": ledger_name or _ledger_transaction_ledger_name(representative_payload),
            "ledger_name": ledger_name or _ledger_transaction_ledger_name(representative_payload),
            "taxable_amount": taxable_amount,
            "gst_amount": "" if abs(gst_amount) < 1e-9 else gst_amount,
            "tds_payable_ledger_name": _ledger_transaction_join_ledger_names(tds_payable_rows),
            "tds_deduction": tds_deduction,
            "tds_payable_amount": tds_deduction,
            "books_tds": tds_deduction,
            "party_ledger_name": party_name,
            "party_name": party_name,
            "party_amount": _ledger_transaction_sum_signed(party_rows),
            "cash_bank_ledger_name": _ledger_transaction_join_ledger_names(cash_bank_rows),
            "cash_bank_amount": _ledger_transaction_sum_signed(cash_bank_rows),
            "tds_receivable_ledger_name": _ledger_transaction_join_ledger_names(tds_receivable_rows),
            "tds_receivable": _ledger_transaction_sum_signed(tds_receivable_rows),
            "other_amount": _ledger_transaction_sum_signed(other_rows),
            "debit_amount": debit_total,
            "credit_amount": credit_total,
            "__transaction_source_record_keys": source_record_keys,
        }
        if str(taxable_amount).strip() != "":
            representative.payload["amount"] = taxable_amount
        out.append(representative)
    return out


def _list_compute_source_records(db: Session, company_id: int, source_mode: ComputeSourceMode) -> list[TdsRecord]:
    if source_mode != "ledger":
        return _list_records(db, company_id, _compute_source_record_type(source_mode))
    ledger_rows = _list_records(db, company_id, "ledger_entry")
    voucher_status_by_key = _ledger_compute_voucher_status_by_key(db, company_id)
    included_rows = [row for row in ledger_rows if _is_ledger_row_included_for_compute(row, voucher_status_by_key)]
    return _derive_ledger_transaction_section_records(included_rows)


def _build_deductee_person_lookup(rows: list[TdsRecord]) -> dict[str, str]:
    lookup: dict[str, str] = {}
    for row in rows:
        if str(row.status or "").strip().lower() == "deleted":
            continue
        payload = row.payload or {}
        pan = _normalize_pan(payload.get("pan") or payload.get("pan_as_per_traces"))
        if not pan:
            continue
        person = str(payload.get("person_status") or payload.get("person_type") or "").strip()
        if person:
            lookup[pan] = person
        elif pan not in lookup:
            lookup[pan] = ""
    return lookup


def _record_type_signature(db: Session, company_id: int, record_type: str) -> tuple[int, int, str]:
    count_value, max_id, max_updated = (
        db.query(
            func.count(TdsRecord.id),
            func.max(TdsRecord.id),
            func.max(TdsRecord.updated_at),
        )
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == record_type,
        )
        .first()
        or (0, 0, None)
    )
    return (
        int(count_value or 0),
        int(max_id or 0),
        max_updated.isoformat() if isinstance(max_updated, datetime) else "",
    )


def _ingestion_saved_cache_prune_locked(now: datetime) -> None:
    expired_keys = [
        key
        for key, entry in INGESTION_SAVED_CACHE.items()
        if isinstance(entry.get("cached_at"), datetime)
        and (now - entry["cached_at"]).total_seconds() > INGESTION_SAVED_CACHE_TTL_SECONDS
    ]
    for key in expired_keys:
        INGESTION_SAVED_CACHE.pop(key, None)

    overflow = len(INGESTION_SAVED_CACHE) - INGESTION_SAVED_CACHE_MAX_ENTRIES
    if overflow <= 0:
        return
    ordered = sorted(
        INGESTION_SAVED_CACHE.items(),
        key=lambda item: item[1].get("cached_at") or datetime.min,
    )
    for key, _ in ordered[:overflow]:
        INGESTION_SAVED_CACHE.pop(key, None)


def _ingestion_saved_cache_get(
    cache_key: tuple[int, str, str, str],
    signature: tuple[int, int, str],
) -> dict[str, Any] | None:
    now = datetime.utcnow()
    with INGESTION_SAVED_CACHE_LOCK:
        _ingestion_saved_cache_prune_locked(now)
        entry = INGESTION_SAVED_CACHE.get(cache_key)
        if not entry:
            return None
        cached_at = entry.get("cached_at")
        if not isinstance(cached_at, datetime):
            INGESTION_SAVED_CACHE.pop(cache_key, None)
            return None
        if (now - cached_at).total_seconds() > INGESTION_SAVED_CACHE_TTL_SECONDS:
            INGESTION_SAVED_CACHE.pop(cache_key, None)
            return None
        if entry.get("signature") != signature:
            INGESTION_SAVED_CACHE.pop(cache_key, None)
            return None
        data = entry.get("data")
        return data if isinstance(data, dict) else None


def _ingestion_saved_cache_set(
    cache_key: tuple[int, str, str, str],
    signature: tuple[int, int, str],
    response: dict[str, Any],
) -> None:
    now = datetime.utcnow()
    with INGESTION_SAVED_CACHE_LOCK:
        INGESTION_SAVED_CACHE[cache_key] = {
            "cached_at": now,
            "signature": signature,
            "data": response,
        }
        _ingestion_saved_cache_prune_locked(now)


def _computed_rows_signature(db: Session, company_id: int, source_mode: ComputeSourceMode, include_deleted: bool) -> tuple[Any, ...]:
    cache_key = (int(company_id), str(source_mode), bool(include_deleted))
    with COMPUTED_SIGNATURE_CACHE_LOCK:
        cached_entry = COMPUTED_SIGNATURE_CACHE.get(cache_key)
        if cached_entry:
            cached_at = cached_entry.get("cached_at")
            cached_signature = cached_entry.get("signature")
            if (
                isinstance(cached_at, datetime)
                and isinstance(cached_signature, tuple)
                and (datetime.utcnow() - cached_at).total_seconds() <= COMPUTED_SIGNATURE_CACHE_TTL_SECONDS
            ):
                return cached_signature

    source_record_type = _compute_source_record_type(source_mode)
    ledger_voucher_mapping_signature: tuple[int, int, str] | None = None
    if source_mode == "ledger":
        ledger_voucher_mapping_signature = _record_type_signature(db, company_id, "ledger_voucher_mapping")
    signature = (
        bool(include_deleted),
        _record_type_signature(db, company_id, source_record_type),
        ledger_voucher_mapping_signature,
        _record_type_signature(db, company_id, "deductee_master"),
        _record_type_signature(db, company_id, "applicability_master"),
    )
    with COMPUTED_SIGNATURE_CACHE_LOCK:
        COMPUTED_SIGNATURE_CACHE[cache_key] = {
            "cached_at": datetime.utcnow(),
            "signature": signature,
        }
    return signature


def _prune_computed_rows_cache_locked() -> None:
    overflow = len(COMPUTED_ROWS_CACHE) - COMPUTED_ROWS_CACHE_MAX_ENTRIES
    if overflow <= 0:
        return
    ordered = sorted(
        COMPUTED_ROWS_CACHE.items(),
        key=lambda item: item[1].get("created_at") or datetime.min,
    )
    for key, _ in ordered[:overflow]:
        COMPUTED_ROWS_CACHE.pop(key, None)


def _build_computed_serialized_rows(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode,
    include_deleted: bool,
) -> list[dict[str, Any]]:
    db_rows = _list_compute_source_records(db, company_id, source_mode)
    if not include_deleted:
        db_rows = [row for row in db_rows if str(row.status or "").strip().lower() != "deleted"]
    deductee_person_by_pan = _build_deductee_person_lookup(_list_records(db, company_id, "deductee_master"))
    applicability_rules_by_key = _build_applicability_rule_payload_lookup(db, company_id)
    return [
        _serialize_computed_transaction_row(
            row,
            deductee_person_by_pan=deductee_person_by_pan,
            applicability_rules_by_key=applicability_rules_by_key,
        )
        for row in db_rows
    ]


def _get_cached_computed_rows(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode,
    include_deleted: bool,
) -> list[dict[str, Any]]:
    cache_key = (int(company_id), str(source_mode), bool(include_deleted))
    signature = _computed_rows_signature(db, company_id, source_mode, include_deleted)
    now = datetime.utcnow()
    with COMPUTED_ROWS_CACHE_LOCK:
        entry = COMPUTED_ROWS_CACHE.get(cache_key)
        if entry and entry.get("signature") == signature:
            expires_at = entry.get("expires_at")
            if isinstance(expires_at, datetime) and expires_at >= now:
                cached_rows = entry.get("rows") or []
                if isinstance(cached_rows, list):
                    return cached_rows
    rows = _build_computed_serialized_rows(
        db=db,
        company_id=company_id,
        source_mode=source_mode,
        include_deleted=include_deleted,
    )
    with COMPUTED_ROWS_CACHE_LOCK:
        COMPUTED_ROWS_CACHE[cache_key] = {
            "signature": signature,
            "rows": rows,
            "created_at": now,
            "expires_at": now + timedelta(seconds=COMPUTED_ROWS_CACHE_TTL_SECONDS),
        }
        _prune_computed_rows_cache_locked()
    return rows


def _is_empty_filter_value(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, bool):
        return not bool(value)
    return not str(value).strip()


def _use_fast_compute_page_path(
    *,
    vendor: str | None,
    pan: str | None,
    section: str | None,
    threshold_status: str | None,
    computation_status: str | None,
    financial_year: str | None,
    nature_of_transaction: str | None,
    person_type: str | None,
    residential_status: str | None,
    tds_applicable: str | None,
    date_from: str | None,
    date_to: str | None,
    status: str | None,
    deductee: str | None,
    amount_min: float | None,
    amount_max: float | None,
    global_search: str | None,
    ingestion_batch: str | None,
    ingestion_book: str | None,
    exceptions_only: bool,
    sort_by: str,
    paginate: bool,
) -> bool:
    if not paginate:
        return False
    if exceptions_only:
        return False
    if amount_min is not None or amount_max is not None:
        return False
    if _normalize_key(sort_by) not in {"", "updated_at", "id"}:
        return False
    return all(
        [
            _is_empty_filter_value(vendor),
            _is_empty_filter_value(pan),
            _is_empty_filter_value(section),
            _is_empty_filter_value(threshold_status),
            _is_empty_filter_value(computation_status),
            _is_empty_filter_value(financial_year),
            _is_empty_filter_value(nature_of_transaction),
            _is_empty_filter_value(person_type),
            _is_empty_filter_value(residential_status),
            _is_empty_filter_value(tds_applicable),
            _is_empty_filter_value(date_from),
            _is_empty_filter_value(date_to),
            _is_empty_filter_value(status),
            _is_empty_filter_value(deductee),
            _is_empty_filter_value(global_search),
            _is_empty_filter_value(ingestion_batch),
            _is_empty_filter_value(ingestion_book),
        ]
    )


def _collect_source_columns(rows: list[dict[str, Any]]) -> list[str]:
    source_columns_seen: set[str] = set()
    source_columns_ordered: list[str] = []
    for item in rows:
        cols = item.get("source_columns") or []
        if not isinstance(cols, list):
            continue
        for col in cols:
            key = str(col or "").strip()
            if not key or key in source_columns_seen:
                continue
            source_columns_seen.add(key)
            source_columns_ordered.append(key)
    return source_columns_ordered


def _build_compute_summary(rows: list[dict[str, Any]], total_transactions: int | None = None) -> dict[str, Any]:
    total = int(total_transactions if total_transactions is not None else len(rows))
    return {
        "total_transactions": total,
        "applicable_transactions": sum(1 for x in rows if bool(x["tds_applicable"]) and x["final_status"] == "computed"),
        "non_applicable_transactions": max(0, total - sum(1 for x in rows if bool(x["tds_applicable"]) and x["final_status"] == "computed")),
        "total_tds_computed": round(sum(_safe_float(x["tds_amount"]) for x in rows), 2),
        "pending_review": sum(1 for x in rows if _normalize_key(x["review_status"]) == "pending_review"),
        "exceptions": sum(1 for x in rows if _normalize_key(x["final_status"]) == "error"),
        "taxable_amount": round(sum(_safe_float(x["computed_amount"]) for x in rows), 2),
        "books_tds": round(sum(_safe_float(x["books_tds"]) for x in rows), 2),
        "computed_tds": round(sum(_safe_float(x["tds_amount"]) for x in rows), 2),
        "variance_total": round(sum(_safe_float(x["variance"]) for x in rows), 2),
        "skipped_records": sum(1 for x in rows if _normalize_key(x["final_status"]) == "skipped"),
        "approved_transactions": sum(1 for x in rows if _normalize_key(x["review_status"]) == "approved"),
        "recomputed_transactions": sum(1 for x in rows if _as_bool(x.get("is_recomputed"), False)),
    }


def _collect_fast_compute_page(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode,
    include_deleted: bool,
    page: int,
    page_size: int,
    sort_dir: Literal["asc", "desc"],
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    safe_page = max(1, int(page or 1))
    safe_page_size = min(500, max(1, int(page_size or 50)))
    reverse_sort = str(sort_dir or "desc").strip().lower() != "asc"
    source_record_type = _compute_source_record_type(source_mode)

    base_query = db.query(TdsRecord).filter(
        TdsRecord.company_id == company_id,
        TdsRecord.record_type == source_record_type,
    )
    if not include_deleted:
        base_query = base_query.filter(TdsRecord.status != "deleted")

    total = int(base_query.count())
    ordered_query = (
        base_query.order_by(TdsRecord.updated_at.asc(), TdsRecord.id.asc())
        if not reverse_sort
        else base_query.order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
    )
    page_rows_db = ordered_query.offset((safe_page - 1) * safe_page_size).limit(safe_page_size).all()

    deductee_person_by_pan = _build_deductee_person_lookup(_list_records(db, company_id, "deductee_master"))
    applicability_rules_by_key = _build_applicability_rule_payload_lookup(db, company_id)
    page_rows = [
        _serialize_computed_transaction_row(
            row,
            deductee_person_by_pan=deductee_person_by_pan,
            applicability_rules_by_key=applicability_rules_by_key,
        )
        for row in page_rows_db
    ]

    source_columns_ordered = _collect_source_columns(page_rows)
    summary = _build_compute_summary(page_rows)
    summary["total_transactions"] = total
    meta = {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "sort_by": "updated_at",
        "sort_dir": "desc" if reverse_sort else "asc",
        "source_mode": source_mode,
        "summary_scope": "page_fast_path",
        "filter_options": {
            "sections": sorted({str(x["section"]) for x in page_rows if str(x["section"]).strip()})[:500],
            "person_types": sorted({str(x["person_type"]) for x in page_rows if str(x["person_type"]).strip()})[:500],
            "residential_statuses": sorted({str(x["residential_status"]) for x in page_rows if str(x["residential_status"]).strip()})[:500],
            "statuses": sorted({str(x["status"]) for x in page_rows if str(x["status"]).strip()})[:500],
            "deductees": sorted({str(x["deductee_name"]) for x in page_rows if str(x["deductee_name"]).strip()})[:500],
            "natures": sorted({str(x.get("nature_of_transaction") or "") for x in page_rows if str(x.get("nature_of_transaction") or "").strip()})[:500],
            "ingestion_batches": sorted({str(x.get("data_ingestion_batch") or "") for x in page_rows if str(x.get("data_ingestion_batch") or "").strip()})[:500],
            "ingestion_books": sorted({str(x.get("data_ingestion_book") or "") for x in page_rows if str(x.get("data_ingestion_book") or "").strip()})[:500],
            "source_columns": source_columns_ordered[:300],
        },
    }
    return page_rows, summary, meta


def _collect_cached_compute_page(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode,
    include_deleted: bool,
    page: int,
    page_size: int,
    sort_dir: Literal["asc", "desc"],
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    safe_page = max(1, int(page or 1))
    safe_page_size = min(500, max(1, int(page_size or 50)))
    reverse_sort = str(sort_dir or "desc").strip().lower() != "asc"

    db_rows = _list_compute_source_records(db, company_id, source_mode)
    if not include_deleted:
        db_rows = [row for row in db_rows if str(row.status or "").strip().lower() != "deleted"]
    total = len(db_rows)
    ordered_rows = db_rows if reverse_sort else list(reversed(db_rows))
    start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size
    page_rows_db = ordered_rows[start:end]

    deductee_person_by_pan = _build_deductee_person_lookup(_list_records(db, company_id, "deductee_master"))
    applicability_rules_by_key = _build_applicability_rule_payload_lookup(db, company_id)
    page_rows = [
        _serialize_computed_transaction_row(
            row,
            deductee_person_by_pan=deductee_person_by_pan,
            applicability_rules_by_key=applicability_rules_by_key,
        )
        for row in page_rows_db
    ]

    source_columns_ordered = _collect_source_columns(page_rows)
    summary = _build_compute_summary(page_rows)
    summary["total_transactions"] = total
    meta = {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "sort_by": "updated_at",
        "sort_dir": "desc" if reverse_sort else "asc",
        "source_mode": source_mode,
        "summary_scope": "page_fast_path",
        "filter_options": {
            "sections": sorted({str(x["section"]) for x in page_rows if str(x["section"]).strip()})[:500],
            "person_types": sorted({str(x["person_type"]) for x in page_rows if str(x["person_type"]).strip()})[:500],
            "residential_statuses": sorted({str(x["residential_status"]) for x in page_rows if str(x["residential_status"]).strip()})[:500],
            "statuses": sorted({str(x["status"]) for x in page_rows if str(x["status"]).strip()})[:500],
            "deductees": sorted({str(x["deductee_name"]) for x in page_rows if str(x["deductee_name"]).strip()})[:500],
            "natures": sorted({str(x.get("nature_of_transaction") or "") for x in page_rows if str(x.get("nature_of_transaction") or "").strip()})[:500],
            "ingestion_batches": sorted({str(x.get("data_ingestion_batch") or "") for x in page_rows if str(x.get("data_ingestion_batch") or "").strip()})[:500],
            "ingestion_books": sorted({str(x.get("data_ingestion_book") or "") for x in page_rows if str(x.get("data_ingestion_book") or "").strip()})[:500],
            "source_columns": source_columns_ordered[:300],
        },
    }
    return page_rows, summary, meta


def _collect_computed_transactions_extended(
    db: Session,
    company_id: int,
    source_mode: ComputeSourceMode = "transaction",
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    threshold_status: str | None = None,
    computation_status: str | None = None,
    financial_year: str | None = None,
    nature_of_transaction: str | None = None,
    person_type: str | None = None,
    residential_status: str | None = None,
    tds_applicable: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    status: str | None = None,
    deductee: str | None = None,
    amount_min: float | None = None,
    amount_max: float | None = None,
    global_search: str | None = None,
    ingestion_batch: str | None = None,
    ingestion_book: str | None = None,
    exceptions_only: bool = False,
    page: int = 1,
    page_size: int = 50,
    sort_by: str = "updated_at",
    sort_dir: Literal["asc", "desc"] = "desc",
    include_deleted: bool = False,
    paginate: bool = True,
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    if _use_fast_compute_page_path(
        vendor=vendor,
        pan=pan,
        section=section,
        threshold_status=threshold_status,
        computation_status=computation_status,
        financial_year=financial_year,
        nature_of_transaction=nature_of_transaction,
        person_type=person_type,
        residential_status=residential_status,
        tds_applicable=tds_applicable,
        date_from=date_from,
        date_to=date_to,
        status=status,
        deductee=deductee,
        amount_min=amount_min,
        amount_max=amount_max,
        global_search=global_search,
        ingestion_batch=ingestion_batch,
        ingestion_book=ingestion_book,
        exceptions_only=exceptions_only,
        sort_by=sort_by,
        paginate=paginate,
    ):
        if source_mode == "ledger":
            return _collect_cached_compute_page(
                db=db,
                company_id=company_id,
                source_mode=source_mode,
                include_deleted=include_deleted,
                page=page,
                page_size=page_size,
                sort_dir=sort_dir,
            )
        return _collect_fast_compute_page(
            db=db,
            company_id=company_id,
            source_mode=source_mode,
            include_deleted=include_deleted,
            page=page,
            page_size=page_size,
            sort_dir=sort_dir,
        )

    items = _get_cached_computed_rows(
        db=db,
        company_id=company_id,
        source_mode=source_mode,
        include_deleted=include_deleted,
    )

    fy_filter = _normalize_financial_year_label(financial_year or "")
    nature_filter = _normalize_key(nature_of_transaction or "")
    bool_tds_applicable = _parse_bool_filter(tds_applicable)
    date_from_obj = _parse_flexible_date(date_from) if date_from else None
    date_to_obj = _parse_flexible_date(date_to) if date_to else None
    text_status = _normalize_key(status)
    global_filter = _normalize_key(global_search)
    person_filter = _normalize_key(person_type)
    residential_filter = _normalize_key(residential_status)
    deductee_filter = _normalize_key(deductee)
    batch_filter = _normalize_key(ingestion_batch)
    book_filter = _normalize_key(ingestion_book)
    vendor_filter = _normalize_key(vendor)
    pan_filter = _normalize_key(pan)
    section_filter = _normalize_key(section)
    threshold_filter = _normalize_key(threshold_status)
    computation_filter = _normalize_key(computation_status)
    amount_min_value = _safe_float(amount_min) if amount_min is not None else None
    amount_max_value = _safe_float(amount_max) if amount_max is not None else None

    filtered: list[dict[str, Any]] = []
    for item in items:
        if vendor_filter and vendor_filter not in _normalize_key(item["vendor"]):
            continue
        if pan_filter and pan_filter not in _normalize_key(item["pan"]):
            continue
        if section_filter and section_filter != _normalize_key(item["section"]):
            continue
        if threshold_filter:
            item_threshold = _normalize_key(item["threshold_status"])
            if threshold_filter == "passed":
                if item_threshold not in {"passed", "single_passed", "aggregate_passed"}:
                    continue
            elif threshold_filter != item_threshold:
                continue
        if computation_filter and computation_filter != _normalize_key(item.get("computation_status") or item["final_status"]):
            continue
        if fy_filter and _normalize_financial_year_label(item["financial_year"]) != fy_filter:
            continue
        if nature_filter and nature_filter not in _normalize_key(item["nature_of_transaction"]):
            if nature_filter not in _normalize_key(item["uploaded_nature_of_transaction"]) and nature_filter not in _normalize_key(item["derived_nature_from_keyword"]):
                continue
        if person_filter and person_filter not in _normalize_key(item["person_type"]):
            continue
        if residential_filter and residential_filter not in _normalize_key(item["residential_status"]):
            continue
        if bool_tds_applicable is not None and bool(item["tds_applicable"]) != bool_tds_applicable:
            continue
        if text_status:
            item_status = _normalize_key(item["status"])
            item_final = _normalize_key(item["final_status"])
            item_review = _normalize_key(item["review_status"])
            if text_status not in {item_status, item_final, item_review}:
                continue
        if deductee_filter and deductee_filter not in _normalize_key(item["deductee_name"]):
            continue
        if batch_filter and batch_filter not in _normalize_key(item.get("data_ingestion_batch")):
            continue
        if book_filter and book_filter not in _normalize_key(item.get("data_ingestion_book")):
            continue
        if amount_min_value is not None and _safe_float(item["amount"]) < amount_min_value:
            continue
        if amount_max_value is not None and _safe_float(item["amount"]) > amount_max_value:
            continue
        if exceptions_only:
            exception_label = _normalize_key(item.get("exception_reason"))
            if _normalize_key(item.get("final_status")) != "error" and not exception_label:
                continue
        if date_from_obj or date_to_obj:
            item_date = _parse_flexible_date(item["transaction_date"])
            if not item_date:
                continue
            if date_from_obj and item_date < date_from_obj:
                continue
            if date_to_obj and item_date > date_to_obj:
                continue
        if global_filter:
            source_flat = ""
            src = item.get("source_data") or {}
            if isinstance(src, dict):
                source_flat = " ".join(str(v) for v in src.values())
            haystack = " ".join(
                [
                    str(item.get("transaction", "")),
                    str(item.get("vendor", "")),
                    str(item.get("deductee_name", "")),
                    str(item.get("pan", "")),
                    str(item.get("section", "")),
                    str(item.get("nature_of_transaction", "")),
                    str(item.get("uploaded_nature_of_transaction", "")),
                    str(item.get("derived_nature_from_keyword", "")),
                    str(item.get("remarks", "")),
                    str(item.get("status", "")),
                    str(item.get("data_ingestion_batch", "")),
                    str(item.get("data_ingestion_book", "")),
                    source_flat,
                ]
            ).lower()
            if global_filter not in haystack:
                continue
        filtered.append(item)

    source_columns_ordered = _collect_source_columns(filtered)

    total = len(filtered)
    reverse_sort = str(sort_dir or "desc").strip().lower() != "asc"
    sort_key = str(sort_by or "transaction_date").strip().lower()
    def sort_value(item: dict[str, Any], key: str) -> Any:
        if key in item:
            return item.get(key)
        src = item.get("source_data") or {}
        if isinstance(src, dict):
            return src.get(key)
        return None
    numeric_sort_fields = {
        "amount",
        "threshold",
        "threshold_considered",
        "applied_rate",
        "tds_amount",
        "computed_amount",
        "books_tds",
        "variance",
        "surcharge_rate",
        "surcharge_amount",
        "cess_rate",
        "cess_amount",
    }
    date_sort_fields = {"transaction_date", "updated_at"}
    if sort_key in numeric_sort_fields:
        filtered.sort(key=lambda x: _safe_float(sort_value(x, sort_key)), reverse=reverse_sort)
    elif sort_key in date_sort_fields:
        filtered.sort(key=lambda x: _parse_flexible_date(sort_value(x, sort_key)) or datetime.min, reverse=reverse_sort)
    else:
        filtered.sort(key=lambda x: _normalize_key(sort_value(x, sort_key) or x.get("transaction")), reverse=reverse_sort)

    safe_page = max(1, int(page or 1))
    safe_page_size = min(500, max(1, int(page_size or 50)))
    if paginate:
        start = (safe_page - 1) * safe_page_size
        end = start + safe_page_size
        page_rows = filtered[start:end]
    else:
        page_rows = filtered
        safe_page = 1

    summary = _build_compute_summary(filtered, total_transactions=total)
    meta = {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "sort_by": sort_key,
        "sort_dir": "desc" if reverse_sort else "asc",
        "source_mode": source_mode,
        "filter_options": {
            "sections": sorted({str(x["section"]) for x in filtered if str(x["section"]).strip()})[:500],
            "person_types": sorted({str(x["person_type"]) for x in filtered if str(x["person_type"]).strip()})[:500],
            "residential_statuses": sorted({str(x["residential_status"]) for x in filtered if str(x["residential_status"]).strip()})[:500],
            "statuses": sorted({str(x["status"]) for x in filtered if str(x["status"]).strip()})[:500],
            "deductees": sorted({str(x["deductee_name"]) for x in filtered if str(x["deductee_name"]).strip()})[:500],
            "natures": sorted({str(x.get("nature_of_transaction") or "") for x in filtered if str(x.get("nature_of_transaction") or "").strip()})[:500],
            "ingestion_batches": sorted({str(x.get("data_ingestion_batch") or "") for x in filtered if str(x.get("data_ingestion_batch") or "").strip()})[:500],
            "ingestion_books": sorted({str(x.get("data_ingestion_book") or "") for x in filtered if str(x.get("data_ingestion_book") or "").strip()})[:500],
            "source_columns": source_columns_ordered[:300],
        },
    }
    return page_rows, summary, meta


@router.get("/compute/transactions")
def list_computed_transactions(
    company_id: int,
    source_mode: ComputeSourceMode = "transaction",
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    threshold_status: str | None = None,
    computation_status: str | None = None,
    financial_year: str | None = None,
    nature_of_transaction: str | None = None,
    person_type: str | None = None,
    residential_status: str | None = None,
    tds_applicable: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    status: str | None = None,
    deductee: str | None = None,
    amount_min: float | None = None,
    amount_max: float | None = None,
    global_search: str | None = None,
    ingestion_batch: str | None = None,
    ingestion_book: str | None = None,
    exceptions_only: bool = False,
    page: int = 1,
    page_size: int = 50,
    sort_by: str = "updated_at",
    sort_dir: Literal["asc", "desc"] = "desc",
    include_deleted: bool = False,
    include_audit: bool = True,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    resolved_source_mode = _normalize_compute_source_mode(source_mode)
    out, summary, meta = _collect_computed_transactions_extended(
        db,
        cid,
        source_mode=resolved_source_mode,
        vendor=vendor,
        pan=pan,
        section=section,
        threshold_status=threshold_status,
        computation_status=computation_status,
        financial_year=financial_year,
        nature_of_transaction=nature_of_transaction,
        person_type=person_type,
        residential_status=residential_status,
        tds_applicable=tds_applicable,
        date_from=date_from,
        date_to=date_to,
        status=status,
        deductee=deductee,
        amount_min=amount_min,
        amount_max=amount_max,
        global_search=global_search,
        ingestion_batch=ingestion_batch,
        ingestion_book=ingestion_book,
        exceptions_only=exceptions_only,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_dir=sort_dir,
        include_deleted=include_deleted,
        paginate=True,
    )
    rows = out
    if not include_audit:
        rows = []
        for item in out:
            if "audit" not in item:
                rows.append(item)
                continue
            trimmed = dict(item)
            trimmed.pop("audit", None)
            rows.append(trimmed)

    return {
        "count": len(out),
        "total": meta["total"],
        "page": meta["page"],
        "page_size": meta["page_size"],
        "source_mode": resolved_source_mode,
        "rows": rows,
        "summary": summary,
        "meta": meta,
    }


@router.get("/compute/transactions/export")
def export_computed_transactions(
    company_id: int,
    format: Literal["xlsx", "csv", "pdf", "json"] = "xlsx",
    source_mode: ComputeSourceMode = "transaction",
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    threshold_status: str | None = None,
    computation_status: str | None = None,
    financial_year: str | None = None,
    nature_of_transaction: str | None = None,
    person_type: str | None = None,
    residential_status: str | None = None,
    tds_applicable: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    status: str | None = None,
    deductee: str | None = None,
    amount_min: float | None = None,
    amount_max: float | None = None,
    global_search: str | None = None,
    ingestion_batch: str | None = None,
    ingestion_book: str | None = None,
    exceptions_only: bool = False,
    sort_by: str = "updated_at",
    sort_dir: Literal["asc", "desc"] = "desc",
    include_deleted: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = _company_scope(company_id)
    resolved_source_mode = _normalize_compute_source_mode(source_mode)
    rows, summary, meta = _collect_computed_transactions_extended(
        db,
        cid,
        source_mode=resolved_source_mode,
        vendor=vendor,
        pan=pan,
        section=section,
        threshold_status=threshold_status,
        computation_status=computation_status,
        financial_year=financial_year,
        nature_of_transaction=nature_of_transaction,
        person_type=person_type,
        residential_status=residential_status,
        tds_applicable=tds_applicable,
        date_from=date_from,
        date_to=date_to,
        status=status,
        deductee=deductee,
        amount_min=amount_min,
        amount_max=amount_max,
        global_search=global_search,
        ingestion_batch=ingestion_batch,
        ingestion_book=ingestion_book,
        exceptions_only=exceptions_only,
        sort_by=sort_by,
        sort_dir=sort_dir,
        include_deleted=include_deleted,
        paginate=False,
    )
    if format == "json":
        payload = {
            "generated_at": datetime.utcnow().isoformat(),
            "summary": summary,
            "meta": meta,
            "rows": rows,
        }
        stream = BytesIO(json.dumps(payload, ensure_ascii=False, default=_json_safe).encode("utf-8"))
        stream.seek(0)
        return StreamingResponse(stream, media_type="application/json", headers={"Content-Disposition": "attachment; filename=computed_transactions.json"})
    source_headers: list[str] = []
    filter_options = (meta or {}).get("filter_options") or {}
    if isinstance(filter_options.get("source_columns"), list):
        source_headers = [str(x).strip() for x in filter_options.get("source_columns") if str(x).strip()]
    if not source_headers:
        seen_cols: set[str] = set()
        for row in rows:
            cols = row.get("source_columns") or []
            if not isinstance(cols, list):
                continue
            for col in cols:
                key = str(col or "").strip()
                if not key or key in seen_cols:
                    continue
                seen_cols.add(key)
                source_headers.append(key)

    computation_headers: list[tuple[str, str]] = [
        ("branch", "branch"),
        ("edox_id", "edox_id"),
        ("accounting_date", "accounting_date"),
        ("vch_typ", "vch_typ"),
        ("vch_no", "voucher_no"),
        ("ref_type", "ref_type"),
        ("ref_data", "ref_data"),
        ("ref_no", "ref_no"),
        ("ledger_name", "ledger_name"),
        ("party_name", "party_name"),
        ("party_pan", "party_pan"),
        ("matched_keyword", "keyword_matched"),
        ("derived_nature_of_transaction", "nature_of_transaction"),
        ("uploaded_nature_of_transaction", "uploaded_nature_of_transaction"),
        ("applicable_section", "section"),
        ("applicable_rate", "applied_rate"),
        ("person_type", "person_type"),
        ("residential_status", "residential_status"),
        ("single_threshold_limit", "single_transaction_threshold"),
        ("aggregate_threshold_limit", "aggregate_threshold"),
        ("single_threshold_status", "single_threshold_status"),
        ("aggregate_threshold_status", "aggregate_threshold_status"),
        ("threshold_status", "threshold_status"),
        ("tds_applicable", "tds_applicable"),
        ("taxable_amount", "computed_amount"),
        ("aggregate_transaction_value", "aggregate_transaction_value"),
        ("tds_deducted_date", "tds_deducted_date"),
        ("tds_amount", "tds_amount"),
        ("computation_status", "computation_status"),
        ("exception_reason", "exception_reason"),
        ("remarks", "remarks"),
        ("status", "status"),
        ("review_status", "review_status"),
        ("final_status", "final_status"),
        ("financial_year", "financial_year"),
        ("transaction_date", "transaction_date"),
        ("deductee_name", "deductee_name"),
        ("pan", "pan"),
        ("vendor", "vendor"),
        ("books_tds", "books_tds"),
        ("variance", "variance"),
        ("data_ingestion_batch", "data_ingestion_batch"),
        ("data_ingestion_book", "data_ingestion_book"),
    ]
    computation_keys = {key for _, key in computation_headers}
    source_headers = [key for key in source_headers if key not in computation_keys]
    headers = [*source_headers, *[label for label, _ in computation_headers]]

    def export_value(row: dict[str, Any], key: str) -> Any:
        if key in row:
            return row.get(key)
        src = row.get("source_data") or {}
        if isinstance(src, dict):
            return src.get(key, "")
        return ""

    def export_cell_value(row: dict[str, Any], key: str, *, for_excel: bool = False) -> Any:
        return _coerce_export_cell_value(export_value(row, key), for_excel=for_excel)
    if format == "csv":
        stream = StringIO()
        csv = csv_writer(stream)
        csv.writerow(headers)
        for row in rows:
            csv.writerow(
                [export_cell_value(row, key) for key in source_headers]
                + [export_cell_value(row, key) for _, key in computation_headers]
            )
        payload = BytesIO(stream.getvalue().encode("utf-8"))
        payload.seek(0)
        return StreamingResponse(payload, media_type="text/csv", headers={"Content-Disposition": "attachment; filename=computed_transactions.csv"})
    if format == "pdf":
        lines = [
            "TDS Computation Export",
            f"Rows: {len(rows)}",
            f"Taxable Amount: {summary.get('taxable_amount', 0)}",
            f"Books TDS: {summary.get('books_tds', 0)}",
            f"Computed TDS: {summary.get('computed_tds', 0)}",
            f"Variance Total: {summary.get('variance_total', 0)}",
            "",
            "Columns: transaction | deductee | pan | section | uploaded_nature | derived_nature | rate | taxable | tds_deducted_date | tds_amount | status",
            "",
        ]
        for row in rows[:2000]:
            lines.append(
                f"{row.get('transaction','')} | {row.get('deductee_name','')} | {row.get('pan','')} | {row.get('section','')} | {row.get('uploaded_nature_of_transaction','')} | {row.get('derived_nature_from_keyword','')} | {row.get('applied_rate',0)} | {row.get('computed_amount',0)} | {row.get('tds_deducted_date','')} | {row.get('tds_amount',0)} | {row.get('status','')}"
            )
        content = _build_simple_pdf(lines)
        return StreamingResponse(BytesIO(content), media_type="application/pdf", headers={"Content-Disposition": "attachment; filename=computed_transactions.pdf"})
    wb = Workbook()
    ws = wb.active
    ws.title = "Computed Transactions"
    ws.append(headers)
    for row in rows:
        ws.append(
            [export_cell_value(row, key, for_excel=True) for key in source_headers]
            + [export_cell_value(row, key, for_excel=True) for _, key in computation_headers]
        )
    out = BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(
        out,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=computed_transactions.xlsx"},
    )


@router.get("/compute/transactions/{transaction_key}")
def get_computed_transaction(
    company_id: int,
    transaction_key: str,
    source_mode: ComputeSourceMode = "transaction",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    resolved_source_mode = _normalize_compute_source_mode(source_mode)
    tx = _find_record(db, cid, _compute_source_record_type(resolved_source_mode), transaction_key)
    if not tx:
        raise HTTPException(status_code=404, detail="Computed record not found")
    applicability_rules_by_key = _build_applicability_rule_payload_lookup(db, cid)
    return {
        "detail": "Computed transaction fetched",
        "source_mode": resolved_source_mode,
        "row": _serialize_computed_transaction_row(tx, applicability_rules_by_key=applicability_rules_by_key),
        "payload": tx.payload or {},
    }


@router.get("/compute/transactions/{transaction_key}/audit")
def get_computed_transaction_audit(
    company_id: int,
    transaction_key: str,
    source_mode: ComputeSourceMode = "transaction",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    resolved_source_mode = _normalize_compute_source_mode(source_mode)
    tx = _find_record(db, cid, _compute_source_record_type(resolved_source_mode), transaction_key)
    if not tx:
        raise HTTPException(status_code=404, detail="Computed record not found")
    applicability_rules_by_key = _build_applicability_rule_payload_lookup(db, cid)
    events = (
        db.query(TdsAuditEvent)
        .filter(
            TdsAuditEvent.company_id == cid,
            TdsAuditEvent.entity_key == transaction_key,
            TdsAuditEvent.entity_type == _compute_source_record_type(resolved_source_mode),
        )
        .order_by(TdsAuditEvent.created_at.desc(), TdsAuditEvent.id.desc())
        .limit(500)
        .all()
    )
    payload = tx.payload or {}
    return {
        "detail": "Audit trail fetched",
        "source_mode": resolved_source_mode,
        "transaction": transaction_key,
        "row": _serialize_computed_transaction_row(tx, applicability_rules_by_key=applicability_rules_by_key),
        "payload_audit": {
            "computation_audit": payload.get("computation_audit") or {},
            "mapping_audit": payload.get("mapping_audit") or [],
            "approval_audit": payload.get("approval_audit") or [],
            "challan_audit": payload.get("challan_audit") or [],
        },
        "events": [
            {
                "id": event.id,
                "event_type": event.event_type,
                "module": event.module,
                "actor": event.actor,
                "entity_type": event.entity_type,
                "entity_key": event.entity_key,
                "status": event.status,
                "details": event.details or {},
                "before_values": event.before_values or {},
                "after_values": event.after_values or {},
                "created_at": event.created_at.isoformat() if event.created_at else None,
            }
            for event in events
        ],
    }


@router.post("/compute/transactions/action")
def apply_computed_transaction_action(
    company_id: int,
    req: ComputeTransactionActionRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    source_mode = _normalize_compute_source_mode(req.source_mode)
    source_record_type = _compute_source_record_type(source_mode)
    action = str(req.action or "").strip().lower()
    _require_computation_action_access(user, action)
    keys = [x.strip() for x in req.transaction_keys if str(x).strip()]
    keys = list(dict.fromkeys(keys))
    if not keys:
        raise HTTPException(status_code=400, detail="At least one record key is required")
    actor = _user_actor(user)
    remarks = str(req.remarks or "").strip()

    if action == "recompute":
        # Recompute with full dataset context so aggregate-threshold state
        # (PAN + nature/section + FY) remains correct even when user selects
        # one/few transactions from the grid.
        result = _compute_transactions(db, cid, req.tolerance, req.round_off, None, source_mode=source_mode)
        _log_audit_event(
            db,
            cid,
            event_type="computation_recompute",
            actor=actor,
            module="computation",
            entity_type=source_record_type,
            entity_key=keys[0] if len(keys) == 1 else f"bulk:{len(keys)}",
            status="completed",
            details={"transaction_keys": keys, "tolerance": req.tolerance, "round_off": req.round_off, "source_mode": source_mode},
        )
        db.commit()
        return {
            "detail": "Selected transactions recomputed (with full aggregate context)",
            "source_mode": source_mode,
            "action": action,
            "updated": len(keys),
            "result": result,
        }

    updated = 0
    missing: list[str] = []
    skipped: list[str] = []
    now_iso = datetime.utcnow().isoformat()
    for key in keys:
        tx = _find_record(db, cid, source_record_type, key)
        if not tx:
            missing.append(key)
            continue
        if tx.locked and action not in {"approve", "reject", "restore"}:
            skipped.append(key)
            continue
        payload = dict(tx.payload or {})
        before_values = {
            "amount": payload.get("amount"),
            "section": payload.get("section"),
            "applied_rate": payload.get("applied_rate"),
            "computed_amount": payload.get("computed_amount"),
            "tds_amount": payload.get("tds_amount"),
            "final_status": payload.get("final_status"),
            "review_status": payload.get("review_status"),
            "status": tx.status,
        }

        if action in {"override", "edit"}:
            override = dict(req.override or {})
            section_override = str(override.get("section") or "").strip().upper()
            if section_override:
                payload["manual_section"] = section_override
                payload["section"] = section_override
            if "deductee_name" in override and str(override.get("deductee_name") or "").strip():
                payload["deductee_name"] = str(override.get("deductee_name")).strip()
            if "uploaded_nature_of_transaction" in override:
                payload["nature_of_transaction_uploaded"] = str(override.get("uploaded_nature_of_transaction") or "").strip()
            if "nature_of_transaction" in override:
                payload["nature_of_transaction"] = str(override.get("nature_of_transaction") or "").strip()

            rate = _safe_float(override.get("applied_rate"), _safe_float(payload.get("applied_rate"), -1))
            if rate >= 0 and ("applied_rate" in override or "manual_override_rate" in override):
                payload["manual_override_rate"] = rate
                payload["applied_rate"] = round(rate, 4)
                payload["manual_override"] = True

            taxable = _safe_float(
                override.get("taxable_amount"),
                _safe_float(override.get("computed_amount"), _safe_float(payload.get("computed_amount"), _safe_float(payload.get("taxable_amount")))),
            )
            if "taxable_amount" in override or "computed_amount" in override:
                taxable = max(0.0, taxable)
                sync_taxable_to_amount_fields(payload, taxable)
                payload["computed_amount"] = round(taxable, 2)
                payload["taxable_amount"] = round(taxable, 2)
            else:
                taxable = _safe_float(payload.get("computed_amount"), _safe_float(payload.get("taxable_amount")))

            surcharge_rate = _safe_float(override.get("surcharge_rate"), _safe_float(payload.get("surcharge_rate")))
            cess_rate = _safe_float(override.get("cess_rate"), _safe_float(payload.get("cess_rate")))
            payload["surcharge_rate"] = round(max(0.0, surcharge_rate), 4)
            payload["cess_rate"] = round(max(0.0, cess_rate), 4)

            base_tds = round(max(0.0, taxable) * max(0.0, _safe_float(payload.get("applied_rate"))) / 100.0, 2)
            surcharge_amount = round(base_tds * payload["surcharge_rate"] / 100.0, 2)
            cess_amount = round((base_tds + surcharge_amount) * payload["cess_rate"] / 100.0, 2)
            calculated = round(base_tds + surcharge_amount + cess_amount, 2)
            if "tds_amount" in override:
                calculated = max(0.0, _safe_float(override.get("tds_amount")))
            manual_tds_applicable = override.get("tds_applicable")
            tds_applicable_value = _as_bool(manual_tds_applicable, calculated > 0 and taxable > 0 and _safe_float(payload.get("applied_rate")) > 0)

            payload["base_tds_amount"] = base_tds
            payload["surcharge_amount"] = surcharge_amount
            payload["cess_amount"] = cess_amount
            payload["tds_amount"] = calculated
            payload["calculated_tds"] = calculated
            payload["tds_applicable"] = tds_applicable_value
            payload["final_status"] = "computed" if tds_applicable_value and calculated > 0 else "skipped"
            payload["computation_status"] = payload["final_status"]
            payload["review_status"] = "pending_review"
            payload["computed_reason"] = "manual_override"
            payload["exception_reason"] = "" if payload["final_status"] == "computed" else str(payload.get("exception_reason") or "Threshold not exceeded")
            payload["remarks"] = remarks or str(override.get("remarks") or payload.get("remarks") or "")
            payload["last_computed_at"] = now_iso
            run_count = int(_safe_float(payload.get("computation_run_count"), 0)) + 1
            payload["computation_run_count"] = run_count
            payload["is_recomputed"] = run_count > 1

            audit = dict(payload.get("computation_audit") or {})
            history = list(audit.get("manual_overrides") or [])
            history.append(
                {
                    "at": now_iso,
                    "actor": actor,
                    "remarks": remarks,
                    "override": override,
                }
            )
            audit["manual_overrides"] = history
            audit["computed_at"] = now_iso
            payload["computation_audit"] = audit

        elif action == "approve":
            payload["review_status"] = "approved"
            payload["reviewed_by"] = actor
            payload["reviewed_at"] = now_iso
            payload["review_remarks"] = remarks
            tx.approved = True

        elif action == "reject":
            payload["review_status"] = "rejected"
            payload["reviewed_by"] = actor
            payload["reviewed_at"] = now_iso
            payload["review_remarks"] = remarks
            tx.approved = False

        elif action == "delete":
            tx.status = "deleted"
            payload["review_status"] = "deleted"
            payload["deleted_by"] = actor
            payload["deleted_at"] = now_iso
            payload["review_remarks"] = remarks

        elif action == "restore":
            tx.status = "active"
            payload["review_status"] = "pending_review"
            payload["restored_by"] = actor
            payload["restored_at"] = now_iso
            payload["review_remarks"] = remarks

        tx.payload = payload
        _log_audit_event(
            db,
            cid,
            event_type=f"computation_{action}",
            actor=actor,
            module="computation",
            entity_type=source_record_type,
            entity_key=tx.record_key,
            status="completed",
            details={"action": action, "remarks": remarks, "source_mode": source_mode},
            before_values=before_values,
            after_values={
                "amount": payload.get("amount"),
                "section": payload.get("section"),
                "applied_rate": payload.get("applied_rate"),
                "computed_amount": payload.get("computed_amount"),
                "tds_amount": payload.get("tds_amount"),
                "final_status": payload.get("final_status"),
                "review_status": payload.get("review_status"),
                "status": tx.status,
            },
        )
        updated += 1

    db.commit()
    return {
        "detail": "Computation action applied",
        "source_mode": source_mode,
        "action": action,
        "updated": updated,
        "missing_transactions": missing,
        "skipped_transactions": skipped,
    }


@router.get("/reconciliation/summary")
def reconciliation_summary(
    company_id: int,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    challan: str | None = None,
    reconciliation_status: str | None = None,
    variance_type: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    _enforce_section_tagging(db, cid)
    transactions = _list_records(db, cid, "transaction")
    challans = _list_records(db, cid, "challan")
    challan_utilization_map, _ = _challan_utilization(db, cid)
    existing_reconciliation = _find_records_by_keys(
        db,
        cid,
        "reconciliation_result",
        [str(row.record_key or "").strip() for row in transactions],
    )

    rows: list[dict[str, Any]] = []
    for row in transactions:
        p = row.payload or {}
        books = round(_safe_float(p.get("books_tds")), 2)
        applicable = round(_safe_float(p.get("calculated_tds")), 2)
        traces = round(_safe_float(p.get("traces_tds")), 2)
        books_vs_applicable = round(books - applicable, 2)
        books_vs_traces = round(books - traces, 2)
        traces_vs_applicable = round(traces - applicable, 2)
        max_variance = max(abs(books_vs_applicable), abs(books_vs_traces), abs(traces_vs_applicable))

        non_zero_pairs = sum(1 for x in [books_vs_applicable, books_vs_traces, traces_vs_applicable] if abs(x) > 0.01)
        if max_variance <= 1:
            status = "matched"
        elif non_zero_pairs >= 2:
            status = "unmatched"
        else:
            status = "partially_matched"

        if status == "matched":
            variance_label = "none"
        elif abs(books_vs_applicable) >= abs(books_vs_traces) and abs(books_vs_applicable) >= abs(traces_vs_applicable):
            variance_label = "books_vs_applicable"
        elif abs(books_vs_traces) >= abs(traces_vs_applicable):
            variance_label = "books_vs_traces"
        else:
            variance_label = "traces_vs_applicable"

        tx_pan = _normalize_pan(p.get("vendor_pan") or p.get("pan"))
        tx_vendor = str(p.get("vendor_name") or p.get("vendor_code") or p.get("vendor_key") or "Unknown")
        tx_section = str(p.get("section") or "UNMAPPED")
        tx_challan = str(p.get("challan_no") or "UNASSIGNED")
        variance_flag = status != "matched"
        existing_payload = {}
        existing = existing_reconciliation.get(str(row.record_key or "").strip())
        if existing and isinstance(existing.payload, dict):
            existing_payload = existing.payload
        existing_comments = [entry for entry in list(existing_payload.get("comments") or []) if isinstance(entry, dict)][-100:]
        existing_audit = [entry for entry in list(existing_payload.get("audit_trail") or []) if isinstance(entry, dict)][-200:]
        workflow_status = str(existing_payload.get("workflow_status") or ("Closed" if status == "matched" else "Pending Review"))
        assignee = str(existing_payload.get("assignee") or "")
        item = {
            "transaction": row.record_key,
            "vendor": tx_vendor,
            "pan": tx_pan or "UNKNOWN",
            "section": tx_section,
            "challan": tx_challan,
            "books_tds": books,
            "applicable_tds": applicable,
            "traces_tds": traces,
            "books_vs_applicable": books_vs_applicable,
            "books_vs_traces": books_vs_traces,
            "traces_vs_applicable": traces_vs_applicable,
            "status": status,
            "variance_type": variance_label,
            "variance_amount": round(max_variance, 2),
            "flagged": variance_flag,
            "workflow_status": workflow_status,
            "assignee": assignee,
            "comments": existing_comments,
            "audit_trail": existing_audit,
            "last_action_at": existing_payload.get("last_action_at"),
            "last_action_by": str(existing_payload.get("last_action_by") or ""),
        }
        if pan and _normalize_key(pan) not in _normalize_key(item["pan"]):
            continue
        if vendor and _normalize_key(vendor) not in _normalize_key(item["vendor"]):
            continue
        if section and _normalize_key(section) != _normalize_key(item["section"]):
            continue
        if challan and _normalize_key(challan) not in _normalize_key(item["challan"]):
            continue
        if reconciliation_status and _normalize_key(reconciliation_status) != _normalize_key(item["status"]):
            continue
        if variance_type and _normalize_key(variance_type) != _normalize_key(item["variance_type"]):
            continue
        rows.append(item)
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type="reconciliation_result",
                record_key=row.record_key,
                payload=item,
                amount=item["variance_amount"],
                notes="Auto generated reconciliation snapshot",
                status=status,
            ),
        )

    pan_buckets: dict[str, dict[str, Any]] = defaultdict(lambda: {"pan": "", "books_tds": 0.0, "applicable_tds": 0.0, "traces_tds": 0.0, "transactions": 0})
    for item in rows:
        key = item["pan"]
        pan_buckets[key]["pan"] = key
        pan_buckets[key]["books_tds"] += _safe_float(item["books_tds"])
        pan_buckets[key]["applicable_tds"] += _safe_float(item["applicable_tds"])
        pan_buckets[key]["traces_tds"] += _safe_float(item["traces_tds"])
        pan_buckets[key]["transactions"] += 1

    pan_rows: list[dict[str, Any]] = []
    for bucket in pan_buckets.values():
        books_vs_traces = round(bucket["books_tds"] - bucket["traces_tds"], 2)
        traces_vs_applicable = round(bucket["traces_tds"] - bucket["applicable_tds"], 2)
        variance_amount = round(max(abs(books_vs_traces), abs(traces_vs_applicable)), 2)
        pan_status = "matched" if variance_amount <= 1 else "partially_matched" if variance_amount <= 50 else "unmatched"
        pan_rows.append(
            {
                **bucket,
                "books_tds": round(bucket["books_tds"], 2),
                "applicable_tds": round(bucket["applicable_tds"], 2),
                "traces_tds": round(bucket["traces_tds"], 2),
                "books_vs_traces": books_vs_traces,
                "traces_vs_applicable": traces_vs_applicable,
                "variance_amount": variance_amount,
                "status": pan_status,
                "matched_with_traces": abs(books_vs_traces) <= 1,
            }
        )

    challan_master = {row.record_key: row for row in challans}
    challan_rows: list[dict[str, Any]] = []
    for challan_key, used in challan_utilization_map.items():
        challan_row = challan_master.get(challan_key)
        identity = _challan_identity(challan_row) if challan_row else {"challan_no": challan_key, "amount_paid": 0.0}
        amount_paid = round(_safe_float(identity.get("amount_paid")), 2)
        utilized = round(_safe_float(used.get("utilized")), 2)
        balance = round(amount_paid - utilized, 2)
        if amount_paid <= 0 and utilized > 0:
            utilization_status = "partially_matched"
        elif utilized == 0:
            utilization_status = "unmatched"
        elif abs(balance) <= 1:
            utilization_status = "matched"
        else:
            utilization_status = "partially_matched"
        challan_rows.append(
            {
                "challan": challan_key,
                "amount_paid": amount_paid,
                "utilized": utilized,
                "balance": balance,
                "mapped_deductions": len(used.get("transactions") or []),
                "utilization_status": utilization_status,
                "transactions": used.get("transactions") or [],
            }
        )

    flagged = sum(1 for x in rows if x["flagged"])
    matched = sum(1 for x in rows if x["status"] == "matched")
    unmatched = sum(1 for x in rows if x["status"] == "unmatched")
    variance_total = round(sum(abs(_safe_float(x["variance_amount"])) for x in rows), 2)
    challan_utilization_status = "healthy" if all(x["utilization_status"] == "matched" for x in challan_rows) else "attention"
    latest_batch = (
        db.query(TdsProcessingBatch)
        .filter(TdsProcessingBatch.company_id == cid)
        .order_by(TdsProcessingBatch.created_at.desc(), TdsProcessingBatch.id.desc())
        .first()
    )
    generated_at = datetime.utcnow().isoformat()
    processing_state = {
        "status": str(latest_batch.status or "idle") if latest_batch else "idle",
        "batch_id": str(latest_batch.batch_id or "") if latest_batch else "",
        "processed_records": int(latest_batch.processed_records or 0) if latest_batch else 0,
        "failed_records": int(latest_batch.failed_records or 0) if latest_batch else 0,
        "total_records": int(latest_batch.total_records or 0) if latest_batch else 0,
        "updated_at": latest_batch.updated_at.isoformat() if latest_batch and latest_batch.updated_at else None,
        "created_at": latest_batch.created_at.isoformat() if latest_batch and latest_batch.created_at else None,
    }

    db.commit()
    return {
        "generated_at": generated_at,
        "count": len(rows),
        "flagged": flagged,
        "rows": rows,
        "multi_level": {
            "books_vs_applicable": rows,
            "books_vs_traces": rows,
            "traces_vs_applicable": rows,
        },
        "pan_level": {
            "rows": pan_rows,
            "summary": {
                "total_pans": len(pan_rows),
                "matched_pans": sum(1 for x in pan_rows if x["status"] == "matched"),
                "unmatched_pans": sum(1 for x in pan_rows if x["status"] == "unmatched"),
            },
        },
        "challan_level": {
            "rows": challan_rows,
            "summary": {
                "total_challans": len(challan_rows),
                "matched_challans": sum(1 for x in challan_rows if x["utilization_status"] == "matched"),
                "unmatched_challans": sum(1 for x in challan_rows if x["utilization_status"] == "unmatched"),
            },
        },
        "summary_cards": {
            "total_records": len(rows),
            "matched_records": matched,
            "unmatched_records": unmatched,
            "variance_amount": variance_total,
            "challan_utilization_status": challan_utilization_status,
        },
        "filters_applied": {
            "pan": pan or "",
            "vendor": vendor or "",
            "section": section or "",
            "challan": challan or "",
            "reconciliation_status": reconciliation_status or "",
            "variance_type": variance_type or "",
        },
        "processing_state": processing_state,
    }


@router.post("/reconciliation/workflow/action")
def reconciliation_workflow_action(
    company_id: int,
    req: ReconciliationWorkflowActionRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = str(req.actor or _user_actor(user) or "system").strip() or "system"
    record = _find_record(db, cid, "reconciliation_result", req.transaction_key)
    if not record:
        raise HTTPException(status_code=404, detail="Reconciliation row not found. Refresh reconciliation first.")

    payload = dict(record.payload or {})
    before_status = str(payload.get("workflow_status") or ("Closed" if _normalize_key(payload.get("status")) == "matched" else "Pending Review"))
    before_assignee = str(payload.get("assignee") or "")
    now_iso = datetime.utcnow().isoformat()

    allowed_statuses = {"Pending Review", "In Progress", "Resolved", "Approved", "Closed"}
    action = req.action
    next_status = before_status
    next_assignee = before_assignee
    comment_text = str(req.comment or "").strip()

    if req.assignee is not None:
        next_assignee = str(req.assignee or "").strip()

    if action == "mark_reviewed":
        next_status = "In Progress" if before_status == "Pending Review" else before_status
    elif action == "resolve_variance":
        next_status = "Resolved"
    elif action == "approve":
        next_status = "Approved"
    elif action == "close":
        next_status = "Closed"
    elif action == "status_update":
        candidate = str(req.workflow_status or "").strip()
        if not candidate:
            raise HTTPException(status_code=400, detail="workflow_status is required for status_update action")
        if candidate not in allowed_statuses:
            raise HTTPException(status_code=400, detail="workflow_status is invalid")
        next_status = candidate
    elif action == "assign":
        next_assignee = str(req.assignee or "").strip()
    elif action == "comment":
        if not comment_text:
            raise HTTPException(status_code=400, detail="comment is required for comment action")

    comments = [entry for entry in list(payload.get("comments") or []) if isinstance(entry, dict)][-100:]
    if comment_text:
        comments.append(
            {
                "id": f"RC-COM-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}",
                "timestamp": now_iso,
                "author": actor,
                "text": comment_text,
            }
        )

    audit_trail = [entry for entry in list(payload.get("audit_trail") or []) if isinstance(entry, dict)][-200:]
    audit_trail.append(
        {
            "id": f"RC-AUD-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}",
            "timestamp": now_iso,
            "actor": actor,
            "action": action,
            "from_status": before_status,
            "to_status": next_status,
            "assignee": next_assignee,
            "comment": comment_text,
        }
    )

    payload = {
        **payload,
        "workflow_status": next_status,
        "assignee": next_assignee,
        "comments": comments,
        "audit_trail": audit_trail,
        "last_action_at": now_iso,
        "last_action_by": actor,
    }
    record.payload = payload
    record.updated_at = datetime.utcnow()

    _log_audit_event(
        db,
        cid,
        event_type=f"reconciliation_{action}",
        actor=actor,
        module="reconciliation",
        entity_type="reconciliation_result",
        entity_key=req.transaction_key,
        status="completed",
        details={
            "transaction_key": req.transaction_key,
            "action": action,
            "workflow_status": next_status,
            "assignee": next_assignee,
            "comment": comment_text,
        },
        before_values={
            "workflow_status": before_status,
            "assignee": before_assignee,
        },
        after_values={
            "workflow_status": next_status,
            "assignee": next_assignee,
            "last_action_at": now_iso,
            "last_action_by": actor,
        },
    )
    db.commit()
    return {
        "detail": "Workflow action saved",
        "transaction_key": req.transaction_key,
        "workflow_status": next_status,
        "assignee": next_assignee,
        "last_action_at": now_iso,
        "last_action_by": actor,
        "comments": comments,
        "audit_trail": audit_trail,
    }


def _reconciliation_pan_left_vs_traces(
    db: Session,
    company_id: int,
    *,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    return_type: str | None = None,
    pan: str | None = None,
    left_source: Literal["tds_working", "tds_accounted_deducted", "ledger_compute"] = "tds_working",
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    fy_filter = _normalize_financial_year_label(financial_year or "")
    ay_filter = _normalize_financial_year_label(assessment_year or "")
    quarter_filter = _normalize_quarter(quarter or "")
    return_type_filter = str(return_type or "").strip().upper()
    pan_filter = _normalize_key(pan or "")

    def _pan_bucket_key(raw_pan: Any, raw_name: Any) -> tuple[str, str]:
        normalized_pan = _normalize_pan(raw_pan)
        display_pan = normalized_pan or "UNKNOWN"
        if normalized_pan:
            return normalized_pan, display_pan
        name_key = _normalize_key(raw_name or "")
        if name_key:
            return f"UNKNOWN::{name_key}", display_pan
        return "UNKNOWN::UNNAMED", display_pan

    traces_files = (
        db.query(ComplianceTracesFile)
        .filter(ComplianceTracesFile.client_id == cid)
        .order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc())
        .all()
    )

    fy_options: set[str] = set()
    ay_options: set[str] = set()
    quarter_options: set[str] = set()
    return_type_options: set[str] = set()

    selected_trace_file_ids: set[int] = set()
    for row in traces_files:
        row_fy = _normalize_financial_year_label(row.financial_year)
        row_ay = _normalize_financial_year_label(row.assessment_year)
        row_quarter = _normalize_quarter(row.quarter)
        row_return_type = str(row.return_type or "").strip().upper()
        if row_fy:
            fy_options.add(row_fy)
        if row_ay:
            ay_options.add(row_ay)
        if row_quarter:
            quarter_options.add(row_quarter)
        if row_return_type:
            return_type_options.add(row_return_type)
        if fy_filter and row_fy != fy_filter:
            continue
        if ay_filter and row_ay != ay_filter:
            continue
        if quarter_filter and row_quarter != quarter_filter:
            continue
        if return_type_filter and row_return_type != return_type_filter:
            continue
        selected_trace_file_ids.add(row.id)

    traces_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )
    if selected_trace_file_ids:
        traces_rows = (
            db.query(ComplianceTracesDeductee)
            .filter(
                ComplianceTracesDeductee.client_id == cid,
                ComplianceTracesDeductee.traces_file_id.in_(list(selected_trace_file_ids)),
            )
            .all()
        )
        for row in traces_rows:
            row_name = str(row.deductee_name or "").strip()
            bucket_key, row_pan = _pan_bucket_key(row.pan, row_name)
            if pan_filter and pan_filter not in _normalize_key(row_pan):
                continue
            row_amount = round(_safe_float(row.deduction_amount), 2)
            row_tds = round(_safe_float(row.traces_tds, row_amount), 2)
            bucket = traces_by_pan[bucket_key]
            bucket["pan"] = row_pan
            if row_name and not bucket["deductee_name"]:
                bucket["deductee_name"] = row_name
            bucket["total_amount"] += row_amount
            bucket["total_tds"] += row_tds
            bucket["rows"] += 1

    left_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )

    if left_source == "tds_accounted_deducted":
        accounted_data = _build_tds_accounted_response(
            db,
            cid,
            table="deducted",
            deducted_subview="final",
        )
        for fy_value in (accounted_data.get("options") or {}).get("financial_years") or []:
            normalized_fy = _normalize_financial_year_label(fy_value)
            if not normalized_fy:
                continue
            fy_options.add(normalized_fy)
            derived_ay = _assessment_year_from_financial_year(normalized_fy)
            if derived_ay:
                ay_options.add(derived_ay)

        accounted_rows = list(accounted_data.get("deducted_final_rows") or accounted_data.get("deducted_rows") or [])
        for row in accounted_rows:
            row_fy = _normalize_financial_year_label(
                row.get("financial_year")
                or _fy_from_date(row.get("accounting_date"))
                or ""
            )
            row_ay = _assessment_year_from_financial_year(row_fy)
            row_quarter = _normalize_quarter(_accounting_quarter(row.get("accounting_date"), row.get("month_bucket")))
            if row_fy:
                fy_options.add(row_fy)
                derived_ay = _assessment_year_from_financial_year(row_fy)
                if derived_ay:
                    ay_options.add(derived_ay)
            if row_quarter:
                quarter_options.add(row_quarter)
            if fy_filter and row_fy != fy_filter:
                continue
            if ay_filter and row_ay != ay_filter:
                continue
            if quarter_filter and row_quarter != quarter_filter:
                continue
            row_name = str(row.get("party_name") or row.get("deductee_name") or "").strip()
            bucket_key, row_pan = _pan_bucket_key(row.get("party_pan") or row.get("pan"), row_name)
            if pan_filter and pan_filter not in _normalize_key(row_pan):
                continue
            # TRACES deduction amount is taxable-base oriented; prefer taxable value
            # for an apples-to-apples comparison and fall back to invoice/amount.
            row_amount = round(
                _safe_float(
                    row.get("taxable_value"),
                    _safe_float(
                        row.get("invoice_value"),
                        _safe_float(row.get("amount")),
                    ),
                ),
                2,
            )
            row_tds = round(
                _safe_float(
                    row.get("tds_deducted"),
                    _safe_float(row.get("tds_payable_amount")),
                ),
                2,
            )
            bucket = left_by_pan[bucket_key]
            bucket["pan"] = row_pan
            if row_name and not bucket["deductee_name"]:
                bucket["deductee_name"] = row_name
            bucket["total_amount"] += row_amount
            bucket["total_tds"] += row_tds
            bucket["rows"] += 1
    elif left_source == "ledger_compute":
        computed_rows = _get_cached_computed_rows(
            db=db,
            company_id=cid,
            source_mode="ledger",
            include_deleted=False,
        )
        for row in computed_rows:
            row_fy = _normalize_financial_year_label(
                row.get("financial_year")
                or _fy_from_date(row.get("transaction_date"))
                or _fy_from_date(row.get("accounting_date"))
                or ""
            )
            row_ay = _assessment_year_from_financial_year(row_fy)
            row_quarter = _normalize_quarter(
                _accounting_quarter(
                    row.get("transaction_date") or row.get("accounting_date"),
                )
            )
            if row_fy:
                fy_options.add(row_fy)
                derived_ay = _assessment_year_from_financial_year(row_fy)
                if derived_ay:
                    ay_options.add(derived_ay)
            if row_quarter:
                quarter_options.add(row_quarter)
            if fy_filter and row_fy != fy_filter:
                continue
            if ay_filter and row_ay != ay_filter:
                continue
            if quarter_filter and row_quarter != quarter_filter:
                continue
            row_name = str(
                row.get("deductee_name")
                or row.get("party_name")
                or row.get("vendor")
                or ""
            ).strip()
            bucket_key, row_pan = _pan_bucket_key(row.get("pan") or row.get("party_pan"), row_name)
            if pan_filter and pan_filter not in _normalize_key(row_pan):
                continue
            row_amount = round(
                _safe_float(
                    row.get("amount"),
                    _safe_float(row.get("computed_amount")),
                ),
                2,
            )
            row_tds = round(
                _safe_float(
                    row.get("tds_amount"),
                    _safe_float(row.get("books_tds"), _safe_float(row.get("calculated_tds"))),
                ),
                2,
            )
            bucket = left_by_pan[bucket_key]
            bucket["pan"] = row_pan
            if row_name and not bucket["deductee_name"]:
                bucket["deductee_name"] = row_name
            bucket["total_amount"] += row_amount
            bucket["total_tds"] += row_tds
            bucket["rows"] += 1
    else:
        books_rows = (
            db.query(TdsRecord)
            .filter(
                TdsRecord.company_id == cid,
                TdsRecord.record_type == "tds_working",
                TdsRecord.status != "deleted",
            )
            .all()
        )
        for row in books_rows:
            payload = row.payload or {}
            row_fy = _normalize_financial_year_label(
                payload.get("financial_year")
                or _fy_from_date(payload.get("accounting_date"))
                or _fy_from_date(payload.get("invoice_date"))
                or ""
            )
            row_ay = _assessment_year_from_financial_year(row_fy)
            row_quarter = _normalize_quarter(payload.get("quarter"))
            if row_fy:
                fy_options.add(row_fy)
                derived_ay = _assessment_year_from_financial_year(row_fy)
                if derived_ay:
                    ay_options.add(derived_ay)
            if row_quarter:
                quarter_options.add(row_quarter)
            if fy_filter and row_fy != fy_filter:
                continue
            if ay_filter and row_ay != ay_filter:
                continue
            if quarter_filter and row_quarter != quarter_filter:
                continue
            row_name = str(
                payload.get("party_name")
                or payload.get("vendor_name")
                or payload.get("deductee_name")
                or payload.get("vendor_code")
                or ""
            ).strip()
            row_pan_source = payload.get("party_pan") or payload.get("vendor_pan") or payload.get("pan") or payload.get("vendor_code")
            bucket_key, row_pan = _pan_bucket_key(row_pan_source, row_name)
            if pan_filter and pan_filter not in _normalize_key(row_pan):
                continue
            row_amount = round(
                _safe_float(
                    payload.get("amount"),
                    _safe_float(
                        payload.get("taxable_value"),
                        _safe_float(payload.get("total_invoice_amount"), _safe_float(row.amount)),
                    ),
                ),
                2,
            )
            row_tds = round(
                _safe_float(
                    payload.get("books_tds"),
                    _safe_float(payload.get("tds_payable_amount"), _safe_float(payload.get("tds_amount"))),
                ),
                2,
            )
            bucket = left_by_pan[bucket_key]
            bucket["pan"] = row_pan
            if row_name and not bucket["deductee_name"]:
                bucket["deductee_name"] = row_name
            bucket["total_amount"] += row_amount
            bucket["total_tds"] += row_tds
            bucket["rows"] += 1

    pan_keys = sorted(set(left_by_pan.keys()) | set(traces_by_pan.keys()))
    rows: list[dict[str, Any]] = []
    for row_key in pan_keys:
        left_bucket = left_by_pan.get(row_key) or {"total_amount": 0.0, "total_tds": 0.0, "rows": 0, "deductee_name": "", "pan": ""}
        traces_bucket = traces_by_pan.get(row_key) or {"total_amount": 0.0, "total_tds": 0.0, "rows": 0, "deductee_name": "", "pan": ""}
        left_total_amount = round(_safe_float(left_bucket.get("total_amount")), 2)
        left_total_tds = round(_safe_float(left_bucket.get("total_tds")), 2)
        traces_total_amount = round(_safe_float(traces_bucket.get("total_amount")), 2)
        traces_total_tds = round(_safe_float(traces_bucket.get("total_tds")), 2)
        diff_total_amount = round(left_total_amount - traces_total_amount, 2)
        diff_total_tds = round(left_total_tds - traces_total_tds, 2)
        status = "matched"
        if abs(diff_total_amount) > 1 or abs(diff_total_tds) > 1:
            status = "partially_matched"
        if abs(diff_total_amount) > 50 or abs(diff_total_tds) > 50:
            status = "unmatched"
        resolved_pan = str(left_bucket.get("pan") or traces_bucket.get("pan") or "UNKNOWN").strip() or "UNKNOWN"
        row_item = {
            "pan": resolved_pan,
            "deductee_name": str(left_bucket.get("deductee_name") or traces_bucket.get("deductee_name") or "UNKNOWN").strip() or "UNKNOWN",
            "books_total_amount": left_total_amount,
            "books_total_tds": left_total_tds,
            "traces_total_amount": traces_total_amount,
            "traces_total_tds": traces_total_tds,
            "difference_total_amount": diff_total_amount,
            "difference_total_tds": diff_total_tds,
            "status": status,
            "books_rows": int(left_bucket.get("rows") or 0),
            "traces_rows": int(traces_bucket.get("rows") or 0),
        }
        if left_source == "tds_accounted_deducted":
            row_item["accounted_total_amount"] = left_total_amount
            row_item["accounted_total_tds"] = left_total_tds
            row_item["accounted_rows"] = int(left_bucket.get("rows") or 0)
        if left_source == "ledger_compute":
            row_item["computed_total_amount"] = left_total_amount
            row_item["computed_total_tds"] = left_total_tds
            row_item["computed_rows"] = int(left_bucket.get("rows") or 0)
        rows.append(row_item)

    rows = sorted(
        rows,
        key=lambda item: (
            -abs(_safe_float(item.get("difference_total_tds"))),
            -abs(_safe_float(item.get("difference_total_amount"))),
            item.get("pan", ""),
            item.get("deductee_name", ""),
        ),
    )

    summary: dict[str, Any] = {
        "total_pans": len(rows),
        "books_total_amount": round(sum(_safe_float(item["books_total_amount"]) for item in rows), 2),
        "books_total_tds": round(sum(_safe_float(item["books_total_tds"]) for item in rows), 2),
        "traces_total_amount": round(sum(_safe_float(item["traces_total_amount"]) for item in rows), 2),
        "traces_total_tds": round(sum(_safe_float(item["traces_total_tds"]) for item in rows), 2),
        "difference_total_amount": round(sum(_safe_float(item["difference_total_amount"]) for item in rows), 2),
        "difference_total_tds": round(sum(_safe_float(item["difference_total_tds"]) for item in rows), 2),
        "matched_pans": sum(1 for item in rows if item["status"] == "matched"),
        "unmatched_pans": sum(1 for item in rows if item["status"] == "unmatched"),
    }
    if left_source == "tds_accounted_deducted":
        summary["accounted_total_amount"] = round(sum(_safe_float(item.get("accounted_total_amount")) for item in rows), 2)
        summary["accounted_total_tds"] = round(sum(_safe_float(item.get("accounted_total_tds")) for item in rows), 2)
    if left_source == "ledger_compute":
        summary["computed_total_amount"] = round(sum(_safe_float(item.get("computed_total_amount")) for item in rows), 2)
        summary["computed_total_tds"] = round(sum(_safe_float(item.get("computed_total_tds")) for item in rows), 2)

    return {
        "count": len(rows),
        "rows": rows,
        "summary": summary,
        "source": {
            "left": left_source,
            "right": "traces_conso",
            "difference_formula": "left - right",
        },
        "options": {
            "financial_year": sorted(fy_options),
            "assessment_year": sorted(ay_options),
            "quarter": sorted(quarter_options),
            "return_type": sorted(return_type_options),
        },
        "filters_applied": {
            "financial_year": fy_filter or "",
            "assessment_year": ay_filter or "",
            "quarter": quarter_filter or "",
            "return_type": return_type_filter or "",
            "pan": str(pan or "").strip().upper(),
        },
    }


def _reconciliation_pan_accounted_vs_computed(
    db: Session,
    company_id: int,
    *,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    pan: str | None = None,
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    fy_filter = _normalize_financial_year_label(financial_year or "")
    ay_filter = _normalize_financial_year_label(assessment_year or "")
    quarter_filter = _normalize_quarter(quarter or "")
    pan_filter = _normalize_key(pan or "")

    def _pan_bucket_key(raw_pan: Any, raw_name: Any) -> tuple[str, str]:
        normalized_pan = _normalize_pan(raw_pan)
        display_pan = normalized_pan or "UNKNOWN"
        if normalized_pan:
            return normalized_pan, display_pan
        name_key = _normalize_key(raw_name or "")
        if name_key:
            return f"UNKNOWN::{name_key}", display_pan
        return "UNKNOWN::UNNAMED", display_pan

    fy_options: set[str] = set()
    ay_options: set[str] = set()
    quarter_options: set[str] = set()

    accounted_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )
    computed_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )

    accounted_data = _build_tds_accounted_response(
        db,
        cid,
        table="deducted",
        deducted_subview="final",
    )
    for fy_value in (accounted_data.get("options") or {}).get("financial_years") or []:
        normalized_fy = _normalize_financial_year_label(fy_value)
        if not normalized_fy:
            continue
        fy_options.add(normalized_fy)
        derived_ay = _assessment_year_from_financial_year(normalized_fy)
        if derived_ay:
            ay_options.add(derived_ay)

    accounted_rows = list(accounted_data.get("deducted_final_rows") or accounted_data.get("deducted_rows") or [])
    for row in accounted_rows:
        row_fy = _normalize_financial_year_label(
            row.get("financial_year")
            or _fy_from_date(row.get("accounting_date"))
            or ""
        )
        row_ay = _assessment_year_from_financial_year(row_fy)
        row_quarter = _normalize_quarter(_accounting_quarter(row.get("accounting_date"), row.get("month_bucket")))
        if row_fy:
            fy_options.add(row_fy)
            derived_ay = _assessment_year_from_financial_year(row_fy)
            if derived_ay:
                ay_options.add(derived_ay)
        if row_quarter:
            quarter_options.add(row_quarter)
        if fy_filter and row_fy != fy_filter:
            continue
        if ay_filter and row_ay != ay_filter:
            continue
        if quarter_filter and row_quarter != quarter_filter:
            continue
        row_name = str(row.get("party_name") or row.get("deductee_name") or "").strip()
        bucket_key, row_pan = _pan_bucket_key(row.get("party_pan") or row.get("pan"), row_name)
        if pan_filter and pan_filter not in _normalize_key(row_pan):
            continue
        row_amount = round(
            _safe_float(
                row.get("taxable_value"),
                _safe_float(
                    row.get("invoice_value"),
                    _safe_float(row.get("amount")),
                ),
            ),
            2,
        )
        row_tds = round(
            _safe_float(
                row.get("tds_deducted"),
                _safe_float(row.get("tds_payable_amount")),
            ),
            2,
        )
        bucket = accounted_by_pan[bucket_key]
        bucket["pan"] = row_pan
        if row_name and not bucket["deductee_name"]:
            bucket["deductee_name"] = row_name
        bucket["total_amount"] += row_amount
        bucket["total_tds"] += row_tds
        bucket["rows"] += 1

    computed_rows = _get_cached_computed_rows(
        db=db,
        company_id=cid,
        source_mode="transaction",
        include_deleted=False,
    )
    for row in computed_rows:
        row_fy = _normalize_financial_year_label(
            row.get("financial_year")
            or _fy_from_date(row.get("transaction_date"))
            or _fy_from_date(row.get("accounting_date"))
            or ""
        )
        row_ay = _assessment_year_from_financial_year(row_fy)
        row_quarter = _normalize_quarter(
            _accounting_quarter(
                row.get("transaction_date") or row.get("accounting_date"),
            )
        )
        if row_fy:
            fy_options.add(row_fy)
            derived_ay = _assessment_year_from_financial_year(row_fy)
            if derived_ay:
                ay_options.add(derived_ay)
        if row_quarter:
            quarter_options.add(row_quarter)
        if fy_filter and row_fy != fy_filter:
            continue
        if ay_filter and row_ay != ay_filter:
            continue
        if quarter_filter and row_quarter != quarter_filter:
            continue
        row_name = str(
            row.get("deductee_name")
            or row.get("party_name")
            or row.get("vendor")
            or ""
        ).strip()
        bucket_key, row_pan = _pan_bucket_key(row.get("pan") or row.get("party_pan"), row_name)
        if pan_filter and pan_filter not in _normalize_key(row_pan):
            continue
        row_amount = round(
            _safe_float(
                row.get("computed_amount"),
                _safe_float(row.get("amount")),
            ),
            2,
        )
        row_tds = round(
            _safe_float(
                row.get("tds_amount"),
                _safe_float(row.get("books_tds"), _safe_float(row.get("calculated_tds"))),
            ),
            2,
        )
        bucket = computed_by_pan[bucket_key]
        bucket["pan"] = row_pan
        if row_name and not bucket["deductee_name"]:
            bucket["deductee_name"] = row_name
        bucket["total_amount"] += row_amount
        bucket["total_tds"] += row_tds
        bucket["rows"] += 1

    pan_keys = sorted(set(accounted_by_pan.keys()) | set(computed_by_pan.keys()))
    rows: list[dict[str, Any]] = []
    for row_key in pan_keys:
        accounted_bucket = accounted_by_pan.get(row_key) or {"total_amount": 0.0, "total_tds": 0.0, "rows": 0, "deductee_name": "", "pan": ""}
        computed_bucket = computed_by_pan.get(row_key) or {"total_amount": 0.0, "total_tds": 0.0, "rows": 0, "deductee_name": "", "pan": ""}
        accounted_total_amount = round(_safe_float(accounted_bucket.get("total_amount")), 2)
        accounted_total_tds = round(_safe_float(accounted_bucket.get("total_tds")), 2)
        computed_total_amount = round(_safe_float(computed_bucket.get("total_amount")), 2)
        computed_total_tds = round(_safe_float(computed_bucket.get("total_tds")), 2)
        diff_total_amount = round(accounted_total_amount - computed_total_amount, 2)
        diff_total_tds = round(accounted_total_tds - computed_total_tds, 2)
        status = "matched"
        if abs(diff_total_amount) > 1 or abs(diff_total_tds) > 1:
            status = "partially_matched"
        if abs(diff_total_amount) > 50 or abs(diff_total_tds) > 50:
            status = "unmatched"
        resolved_pan = str(accounted_bucket.get("pan") or computed_bucket.get("pan") or "UNKNOWN").strip() or "UNKNOWN"
        rows.append(
            {
                "pan": resolved_pan,
                "deductee_name": str(accounted_bucket.get("deductee_name") or computed_bucket.get("deductee_name") or "UNKNOWN").strip() or "UNKNOWN",
                "books_total_amount": accounted_total_amount,
                "books_total_tds": accounted_total_tds,
                "traces_total_amount": computed_total_amount,
                "traces_total_tds": computed_total_tds,
                "difference_total_amount": diff_total_amount,
                "difference_total_tds": diff_total_tds,
                "status": status,
                "books_rows": int(accounted_bucket.get("rows") or 0),
                "traces_rows": int(computed_bucket.get("rows") or 0),
                "accounted_total_amount": accounted_total_amount,
                "accounted_total_tds": accounted_total_tds,
                "accounted_rows": int(accounted_bucket.get("rows") or 0),
                "computed_total_amount": computed_total_amount,
                "computed_total_tds": computed_total_tds,
                "computed_rows": int(computed_bucket.get("rows") or 0),
            }
        )

    rows = sorted(
        rows,
        key=lambda item: (
            -abs(_safe_float(item.get("difference_total_tds"))),
            -abs(_safe_float(item.get("difference_total_amount"))),
            item.get("pan", ""),
            item.get("deductee_name", ""),
        ),
    )

    summary: dict[str, Any] = {
        "total_pans": len(rows),
        "books_total_amount": round(sum(_safe_float(item["books_total_amount"]) for item in rows), 2),
        "books_total_tds": round(sum(_safe_float(item["books_total_tds"]) for item in rows), 2),
        "traces_total_amount": round(sum(_safe_float(item["traces_total_amount"]) for item in rows), 2),
        "traces_total_tds": round(sum(_safe_float(item["traces_total_tds"]) for item in rows), 2),
        "difference_total_amount": round(sum(_safe_float(item["difference_total_amount"]) for item in rows), 2),
        "difference_total_tds": round(sum(_safe_float(item["difference_total_tds"]) for item in rows), 2),
        "matched_pans": sum(1 for item in rows if item["status"] == "matched"),
        "unmatched_pans": sum(1 for item in rows if item["status"] == "unmatched"),
        "accounted_total_amount": round(sum(_safe_float(item.get("accounted_total_amount")) for item in rows), 2),
        "accounted_total_tds": round(sum(_safe_float(item.get("accounted_total_tds")) for item in rows), 2),
        "computed_total_amount": round(sum(_safe_float(item.get("computed_total_amount")) for item in rows), 2),
        "computed_total_tds": round(sum(_safe_float(item.get("computed_total_tds")) for item in rows), 2),
    }

    return {
        "count": len(rows),
        "rows": rows,
        "summary": summary,
        "source": {
            "left": "tds_accounted_deducted",
            "right": "transaction_compute",
            "difference_formula": "left - right",
        },
        "options": {
            "financial_year": sorted(fy_options),
            "assessment_year": sorted(ay_options),
            "quarter": sorted(quarter_options),
            "return_type": [],
        },
        "filters_applied": {
            "financial_year": fy_filter or "",
            "assessment_year": ay_filter or "",
            "quarter": quarter_filter or "",
            "return_type": "",
            "pan": str(pan or "").strip().upper(),
        },
    }


@router.get("/reconciliation/pan-books-vs-traces")
def reconciliation_pan_books_vs_traces(
    company_id: int,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    return_type: str | None = None,
    pan: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _reconciliation_pan_left_vs_traces(
        db,
        company_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        quarter=quarter,
        return_type=return_type,
        pan=pan,
        left_source="tds_working",
    )


@router.get("/reconciliation/pan-accounted-vs-traces")
def reconciliation_pan_accounted_vs_traces(
    company_id: int,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    return_type: str | None = None,
    pan: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _reconciliation_pan_left_vs_traces(
        db,
        company_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        quarter=quarter,
        return_type=return_type,
        pan=pan,
        left_source="tds_accounted_deducted",
    )


@router.get("/reconciliation/pan-computed-vs-traces")
def reconciliation_pan_computed_vs_traces(
    company_id: int,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    return_type: str | None = None,
    pan: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return _reconciliation_pan_left_vs_traces(
        db,
        company_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        quarter=quarter,
        return_type=return_type,
        pan=pan,
        left_source="ledger_compute",
    )


@router.get("/reconciliation/pan-accounted-vs-computed")
def reconciliation_pan_accounted_vs_computed(
    company_id: int,
    financial_year: str | None = None,
    assessment_year: str | None = None,
    quarter: str | None = None,
    return_type: str | None = None,
    pan: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _ = return_type
    return _reconciliation_pan_accounted_vs_computed(
        db,
        company_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        quarter=quarter,
        pan=pan,
    )


@router.get("/variance/summary")
def variance_summary(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    result = _variance_analysis_snapshot(
        db=db,
        company_id=cid,
        comparison_type="books_vs_traces",
        filters={},
    )
    return {
        "summary_cards": result["summary_cards"],
        "pan_level": result["grouped"]["pan"],
        "vendor_level": result["grouped"]["vendor"],
        "section_level": result["grouped"]["section"],
        "challan_level": result["grouped"]["challan"],
    }


def _variance_defaults(db: Session, company_id: int) -> dict[str, float]:
    existing = _find_record(db, company_id, "variance_tolerance_config", "default")
    payload = (existing.payload if existing else {}) or {}
    return {
        "amount_tolerance": max(0.0, _safe_float(payload.get("amount_tolerance"), 1.0)),
        "percentage_tolerance": max(0.0, _safe_float(payload.get("percentage_tolerance"), 1.0)),
        "round_off_limit": max(0.0, _safe_float(payload.get("round_off_limit"), 1.0)),
    }


def _comparison_values(payload: dict[str, Any], comparison_type: str) -> tuple[float, float]:
    books = round(_safe_float(payload.get("books_tds")), 2)
    applicable = round(_safe_float(payload.get("calculated_tds")), 2)
    traces = round(_safe_float(payload.get("traces_tds")), 2)
    tds_working = round(_safe_float(payload.get("tds_working_tds"), books), 2)
    if comparison_type == "traces_vs_applicable":
        return traces, applicable
    if comparison_type == "books_vs_applicable":
        return books, applicable
    if comparison_type == "traces_vs_tds_working":
        return traces, tds_working
    return books, traces


def _variance_pan_traces_vs_tds_working_rows(db: Session, company_id: int, financial_year: str | None = None) -> list[dict[str, Any]]:
    fy_filter = _normalize_financial_year_label(financial_year or "")
    traces_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )
    trace_file_rows = (
        db.query(ComplianceTracesFile.id, ComplianceTracesFile.financial_year)
        .filter(ComplianceTracesFile.client_id == company_id)
        .all()
    )
    trace_file_ids: list[int] = []
    for file_id, file_fy in trace_file_rows:
        row_fy = _normalize_financial_year_label(file_fy)
        if fy_filter and row_fy != fy_filter:
            continue
        trace_file_ids.append(int(file_id))
    if trace_file_ids:
        traces_rows = (
            db.query(ComplianceTracesDeductee)
            .filter(
                ComplianceTracesDeductee.client_id == company_id,
                ComplianceTracesDeductee.traces_file_id.in_(trace_file_ids),
            )
            .all()
        )
        for row in traces_rows:
            row_pan = _normalize_pan(row.pan) or "UNKNOWN"
            row_amount = round(_safe_float(row.deduction_amount), 2)
            row_tds = round(_safe_float(row.traces_tds, row_amount), 2)
            bucket = traces_by_pan[row_pan]
            bucket["pan"] = row_pan
            if not bucket["deductee_name"]:
                bucket["deductee_name"] = str(row.deductee_name or "").strip()
            bucket["total_amount"] += row_amount
            bucket["total_tds"] += row_tds
            bucket["rows"] += 1

    tds_working_by_pan: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pan": "", "deductee_name": "", "total_amount": 0.0, "total_tds": 0.0, "rows": 0}
    )
    tds_working_rows = (
        db.query(TdsRecord)
        .filter(
            TdsRecord.company_id == company_id,
            TdsRecord.record_type == "tds_working",
            TdsRecord.status != "deleted",
        )
        .all()
    )
    for row in tds_working_rows:
        payload = row.payload or {}
        row_fy = _normalize_financial_year_label(
            payload.get("financial_year")
            or _fy_from_date(payload.get("accounting_date"))
            or _fy_from_date(payload.get("invoice_date"))
            or ""
        )
        if fy_filter and row_fy != fy_filter:
            continue
        row_pan = _normalize_pan(
            payload.get("party_pan") or payload.get("vendor_pan") or payload.get("pan") or payload.get("vendor_code")
        ) or "UNKNOWN"
        row_amount = round(
            _safe_float(
                payload.get("amount"),
                _safe_float(
                    payload.get("taxable_value"),
                    _safe_float(payload.get("total_invoice_amount"), _safe_float(row.amount)),
                ),
            ),
            2,
        )
        row_tds = round(
            _safe_float(
                payload.get("books_tds"),
                _safe_float(payload.get("tds_payable_amount"), _safe_float(payload.get("tds_amount"))),
            ),
            2,
        )
        row_name = str(
            payload.get("party_name")
            or payload.get("vendor_name")
            or payload.get("deductee_name")
            or payload.get("vendor_code")
            or ""
        ).strip()
        bucket = tds_working_by_pan[row_pan]
        bucket["pan"] = row_pan
        if not bucket["deductee_name"]:
            bucket["deductee_name"] = row_name
        bucket["total_amount"] += row_amount
        bucket["total_tds"] += row_tds
        bucket["rows"] += 1

    pans = sorted(set(tds_working_by_pan.keys()) | set(traces_by_pan.keys()))
    rows: list[dict[str, Any]] = []
    for row_pan in pans:
        working_bucket = tds_working_by_pan.get(row_pan) or {
            "total_amount": 0.0,
            "total_tds": 0.0,
            "rows": 0,
            "deductee_name": "",
        }
        traces_bucket = traces_by_pan.get(row_pan) or {
            "total_amount": 0.0,
            "total_tds": 0.0,
            "rows": 0,
            "deductee_name": "",
        }
        working_total_amount = round(_safe_float(working_bucket.get("total_amount")), 2)
        working_total_tds = round(_safe_float(working_bucket.get("total_tds")), 2)
        traces_total_amount = round(_safe_float(traces_bucket.get("total_amount")), 2)
        traces_total_tds = round(_safe_float(traces_bucket.get("total_tds")), 2)
        rows.append(
            {
                "transaction": f"PAN::{row_pan}",
                "pan": row_pan,
                "vendor": str(working_bucket.get("deductee_name") or traces_bucket.get("deductee_name") or "UNKNOWN").strip() or "UNKNOWN",
                "section": "PAN_AGGREGATE",
                "challan": "PAN_AGGREGATE",
                "left_amount": traces_total_tds,
                "right_amount": working_total_tds,
                "traces_total_amount": traces_total_amount,
                "traces_total_tds": traces_total_tds,
                "tds_working_total_amount": working_total_amount,
                "tds_working_total_tds": working_total_tds,
                "traces_rows": int(traces_bucket.get("rows") or 0),
                "tds_working_rows": int(working_bucket.get("rows") or 0),
            }
        )
    return rows


def _variance_analysis_snapshot(
    db: Session,
    company_id: int,
    comparison_type: str,
    filters: dict[str, Any],
) -> dict[str, Any]:
    defaults = _variance_defaults(db, company_id)
    financial_year = _normalize_financial_year_label(filters.get("financial_year") or filters.get("tax_year") or "")
    amount_tolerance = max(0.0, _safe_float(filters.get("amount_tolerance"), defaults["amount_tolerance"]))
    percentage_tolerance = max(0.0, _safe_float(filters.get("percentage_tolerance"), defaults["percentage_tolerance"]))
    round_off_limit = max(0.0, _safe_float(filters.get("round_off_limit"), defaults["round_off_limit"]))
    source_rows: list[dict[str, Any]]
    if comparison_type == "traces_vs_tds_working":
        source_rows = _variance_pan_traces_vs_tds_working_rows(db, company_id, financial_year=financial_year)
    else:
        transactions = _list_records(db, company_id, "transaction")
        source_rows = []
        for tx in transactions:
            payload = tx.payload or {}
            row_fy = _normalize_financial_year_label(
                payload.get("financial_year")
                or _fy_from_date(payload.get("accounting_date"))
                or _fy_from_date(payload.get("invoice_date"))
                or ""
            )
            if financial_year and row_fy != financial_year:
                continue
            lhs, rhs = _comparison_values(payload, comparison_type)
            source_rows.append(
                {
                    "transaction": tx.record_key,
                    "pan": _normalize_pan(payload.get("vendor_pan") or payload.get("pan")) or "UNKNOWN",
                    "vendor": str(payload.get("vendor_name") or payload.get("vendor_code") or payload.get("vendor_key") or "Unknown"),
                    "section": str(payload.get("section") or "UNMAPPED"),
                    "challan": str(payload.get("challan_no") or "UNASSIGNED"),
                    "financial_year": row_fy,
                    "left_amount": lhs,
                    "right_amount": rhs,
                }
            )
    rows: list[dict[str, Any]] = []
    grouped_input: dict[str, dict[str, Any]] = {
        "pan": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "vendor": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "section": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "challan": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
    }

    for source in source_rows:
        lhs = round(_safe_float(source.get("left_amount")), 2)
        rhs = round(_safe_float(source.get("right_amount")), 2)
        variance = round(lhs - rhs, 2)
        base = abs(rhs)
        variance_pct = round((abs(variance) / base) * 100, 2) if base > 0 else (100.0 if abs(variance) > 0 else 0.0)
        tolerance_status = "within_tolerance" if (abs(variance) <= amount_tolerance or variance_pct <= percentage_tolerance) else "outside_tolerance"
        variance_status = "acceptable_variance" if tolerance_status == "within_tolerance" else "mismatch"
        round_off_suggestion = round(-variance, 2) if abs(variance) <= round_off_limit and tolerance_status == "outside_tolerance" else 0.0
        round_off_status = "suggested" if round_off_suggestion else "none"
        pan = _normalize_pan(source.get("pan")) or "UNKNOWN"
        vendor = str(source.get("vendor") or "Unknown")
        section = str(source.get("section") or "UNMAPPED")
        challan = str(source.get("challan") or "UNASSIGNED")
        item = {
            **source,
            "transaction": str(source.get("transaction") or f"{pan}:{section}:{challan}"),
            "pan": pan,
            "vendor": vendor,
            "section": section,
            "challan": challan,
            "comparison_type": comparison_type,
            "left_amount": lhs,
            "right_amount": rhs,
            "variance_amount": variance,
            "variance_abs": abs(variance),
            "variance_pct": variance_pct,
            "variance_status": variance_status,
            "tolerance_status": tolerance_status,
            "round_off_status": round_off_status,
            "round_off_suggestion": round_off_suggestion,
            "unresolved": variance_status == "mismatch" and not round_off_suggestion,
        }
        if filters.get("pan") and _normalize_key(filters["pan"]) not in _normalize_key(item["pan"]):
            continue
        if filters.get("vendor") and _normalize_key(filters["vendor"]) not in _normalize_key(item["vendor"]):
            continue
        if filters.get("section") and _normalize_key(filters["section"]) != _normalize_key(item["section"]):
            continue
        if filters.get("challan") and _normalize_key(filters["challan"]) not in _normalize_key(item["challan"]):
            continue
        if filters.get("variance_status") and _normalize_key(filters["variance_status"]) != _normalize_key(item["variance_status"]):
            continue
        if filters.get("tolerance_status") and _normalize_key(filters["tolerance_status"]) != _normalize_key(item["tolerance_status"]):
            continue
        rows.append(item)
        for dim, key in [("pan", pan), ("vendor", vendor), ("section", section), ("challan", challan)]:
            b = grouped_input[dim][key]
            b["group_key"] = key
            b["transactions"] += 1
            b["variance"] += abs(variance)
            if variance_status == "acceptable_variance":
                b["acceptable"] += abs(variance)
            else:
                b["mismatch"] += 1

    grouped = {
        dim: [
            {
                **bucket,
                "variance": round(bucket["variance"], 2),
                "acceptable": round(bucket["acceptable"], 2),
            }
            for bucket in buckets.values()
        ]
        for dim, buckets in grouped_input.items()
    }

    round_off_preview: list[dict[str, Any]] = []
    for item in rows:
        if not item["round_off_suggestion"]:
            continue
        round_off_preview.append(
            {
                "transaction": item["transaction"],
                "challan": item["challan"],
                "comparison_type": item["comparison_type"],
                "existing_variance": item["variance_amount"],
                "round_off_adjustment": item["round_off_suggestion"],
                "adjusted_variance": round(item["variance_amount"] + item["round_off_suggestion"], 2),
            }
        )

    return {
        "comparison_type": comparison_type,
        "tolerance": {
            "amount_tolerance": amount_tolerance,
            "percentage_tolerance": percentage_tolerance,
            "round_off_limit": round_off_limit,
        },
        "summary_cards": {
            "total_variance": round(sum(x["variance_abs"] for x in rows), 2),
            "acceptable_variance": round(sum(x["variance_abs"] for x in rows if x["variance_status"] == "acceptable_variance"), 2),
            "mismatches": sum(1 for x in rows if x["variance_status"] == "mismatch"),
            "round_off_adjustments": round(sum(abs(_safe_float(x["round_off_adjustment"])) for x in round_off_preview), 2),
            "unresolved_items": sum(1 for x in rows if x["unresolved"]),
            "records": len(rows),
        },
        "grouped": grouped,
        "records": rows,
        "round_off_preview": round_off_preview,
    }


@router.get("/variance/analysis")
def variance_analysis(
    company_id: int,
    comparison_type: str = "books_vs_traces",
    financial_year: str | None = None,
    tax_year: str | None = None,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    challan: str | None = None,
    variance_status: str | None = None,
    tolerance_status: str | None = None,
    amount_tolerance: float | None = None,
    percentage_tolerance: float | None = None,
    round_off_limit: float | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    result = _variance_analysis_snapshot(
        db=db,
        company_id=cid,
        comparison_type=comparison_type,
        filters={
            "financial_year": financial_year,
            "tax_year": tax_year,
            "pan": pan,
            "vendor": vendor,
            "section": section,
            "challan": challan,
            "variance_status": variance_status,
            "tolerance_status": tolerance_status,
            "amount_tolerance": amount_tolerance,
            "percentage_tolerance": percentage_tolerance,
            "round_off_limit": round_off_limit,
        },
    )
    return {
        "detail": "Variance analysis snapshot",
        **result,
    }


@router.get("/variance/tolerance")
def variance_tolerance(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _variance_defaults(db, cid)


@router.post("/variance/tolerance")
def save_variance_tolerance(
    company_id: int,
    req: VarianceToleranceRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    _upsert_record(
        db,
        cid,
        TdsUpsert(
            record_type="variance_tolerance_config",
            record_key="default",
            payload={
                "amount_tolerance": req.amount_tolerance,
                "percentage_tolerance": req.percentage_tolerance,
                "round_off_limit": req.round_off_limit,
                "updated_by": actor,
                "updated_at": datetime.utcnow().isoformat(),
            },
            amount=req.amount_tolerance,
            notes="Variance tolerance configuration",
            status="active",
        ),
    )
    db.commit()
    return {"detail": "Variance tolerance configuration saved", **_variance_defaults(db, cid)}


@router.post("/variance/round-off/apply")
def variance_round_off_apply(
    company_id: int,
    req: VarianceRoundOffApplyRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    result = _variance_analysis_snapshot(
        db=db,
        company_id=cid,
        comparison_type=req.comparison_type,
        filters={
            "financial_year": req.financial_year,
            "tax_year": req.tax_year,
            "pan": req.pan,
            "vendor": req.vendor,
            "section": req.section,
            "challan": req.challan,
            "variance_status": req.variance_status,
            "tolerance_status": req.tolerance_status,
            "amount_tolerance": req.amount_tolerance,
            "percentage_tolerance": req.percentage_tolerance,
            "round_off_limit": req.round_off_limit,
        },
    )
    actor = _user_actor(user)
    saved = 0
    for idx, row in enumerate(result["round_off_preview"], start=1):
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type="variance_round_off_adjustment",
                record_key=f'{req.comparison_type}:{row["transaction"]}:{idx}',
                payload={
                    **row,
                    "saved_by": actor,
                    "saved_at": datetime.utcnow().isoformat(),
                },
                amount=_safe_float(row.get("round_off_adjustment")),
                notes="Variance round-off adjustment",
                status="active",
            ),
        )
        saved += 1
    db.commit()
    return {"detail": "Round-off adjustments saved", "saved": saved, "preview_count": len(result["round_off_preview"])}


def _challan_management_snapshot(db: Session, company_id: int, filters: dict[str, bool] | None = None) -> dict[str, Any]:
    filters = filters or {}
    challans = _list_records(db, company_id, "challan")
    utilization, auto_tagged = _challan_utilization(db, company_id)
    groups: dict[str, list[str]] = defaultdict(list)
    for ch in challans:
        identity = _challan_identity(ch)
        groups[identity["fingerprint"]].append(ch.record_key)
    duplicate_keys = {key for members in groups.values() if len(members) > 1 for key in members}
    rows: list[dict[str, Any]] = []
    total_paid = 0.0
    total_utilized = 0.0
    unutilized_count = 0
    for ch in challans:
        p = ch.payload or {}
        identity = _challan_identity(ch)
        mapped = utilization.get(ch.record_key, {"utilized": 0.0, "transactions": []})
        paid = identity["amount_paid"]
        utilized = round(mapped["utilized"], 2)
        balance = round(paid - utilized, 2)
        source = str(p.get("source") or ("traces" if p.get("created_from") == "traces_upload" else "manual"))
        status = "utilized" if balance <= 0 and utilized > 0 else "partially_utilized" if utilized > 0 else "unutilized"
        if ch.record_key in duplicate_keys:
            status = "duplicate"
        if p.get("status") == "merged":
            status = "merged"
        item = {
            "challan": ch.record_key,
            "challan_number": identity["challan_no"],
            "bsr_code": identity["bsr_code"],
            "deposit_date": identity["deposit_date"],
            "amount_paid": paid,
            "amount_utilized": utilized,
            "balance_amount": balance,
            "source": source,
            "status": status,
            "is_duplicate": ch.record_key in duplicate_keys,
            "is_traces_created": source == "traces",
            "is_manual_created": source == "manual",
            "zero_utilization": utilized == 0,
            "excess_utilization": balance < 0,
            "mapped_deductions": len(mapped["transactions"]),
            "audit": p.get("challan_audit") or [],
        }
        if filters.get("utilized") and not (utilized > 0 and balance <= 0):
            continue
        if filters.get("partially_utilized") and not (utilized > 0 and balance > 0):
            continue
        if filters.get("unutilized") and utilized != 0:
            continue
        if filters.get("duplicate") and not item["is_duplicate"]:
            continue
        if filters.get("traces_created") and not item["is_traces_created"]:
            continue
        if filters.get("manual_created") and not item["is_manual_created"]:
            continue
        rows.append(item)
        total_paid += paid
        total_utilized += utilized
        if utilized == 0:
            unutilized_count += 1

    return {
        "rows": rows,
        "summary": {
            "total_challan_amount": round(total_paid, 2),
            "utilized_amount": round(total_utilized, 2),
            "balance_amount": round(total_paid - total_utilized, 2),
            "unutilized_challans": unutilized_count,
            "duplicate_challans": len([x for x in rows if x["is_duplicate"]]),
            "auto_tagged_deductions": auto_tagged,
        },
    }


@router.get("/challan/management")
def challan_management(
    company_id: int,
    utilized: bool = False,
    partially_utilized: bool = False,
    unutilized: bool = False,
    duplicate: bool = False,
    traces_created: bool = False,
    manual_created: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    snapshot = _build_challan_management_extended_snapshot(
        db,
        cid,
        {
            "utilized": utilized,
            "partially_utilized": partially_utilized,
            "unutilized": unutilized,
            "duplicate": duplicate,
            "traces_created": traces_created,
            "manual_created": manual_created,
        },
    )
    return {"detail": "Challan management snapshot", **snapshot}


@router.get("/challan/{challan_key}/mappings")
def challan_mappings(challan_key: str, company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    challan = _find_record(db, cid, "challan", challan_key)
    if not challan:
        raise HTTPException(status_code=404, detail="Challan not found")
    utilization, _ = _challan_utilization(db, cid)
    mapped = utilization.get(challan_key, {"utilized": 0.0, "transactions": []})
    return {
        "challan": challan_key,
        "mapped_count": len(mapped["transactions"]),
        "utilized_amount": mapped["utilized"],
        "rows": mapped["transactions"],
    }


@router.post("/challan/auto-tag")
def challan_auto_tag(company_id: int, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    challans = {row.record_key for row in _list_records(db, cid, "challan")}
    transactions = _list_records(db, cid, "transaction")
    tagged = 0
    skipped = 0
    for tx in transactions:
        p = tx.payload or {}
        if str(p.get("challan_tag_source") or "") == "manual":
            skipped += 1
            continue
        hinted = str(p.get("challan_no") or p.get("voucher_no") or "").strip()
        if not hinted or hinted not in challans:
            skipped += 1
            continue
        next_payload = {**p, "challan_no": hinted, "challan_tag_source": "auto"}
        next_payload = _append_challan_audit(next_payload, "auto_tag", actor, {"transaction_key": tx.record_key, "challan_no": hinted})
        tx.payload = next_payload
        tagged += 1
    db.commit()
    return {"detail": "Auto tagging completed", "tagged": tagged, "skipped": skipped}


@router.post("/challan/map")
def challan_map(company_id: int, req: ChallanMapRequest, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    challan = _find_record(db, cid, "challan", req.challan_no)
    if not challan:
        raise HTTPException(status_code=404, detail="Challan not found")
    actor = _user_actor(user)
    updated = 0
    missing: list[str] = []
    for tx_key in [str(x).strip() for x in req.transaction_keys if str(x).strip()]:
        tx = _find_record(db, cid, "transaction", tx_key)
        if not tx:
            missing.append(tx_key)
            continue
        p = tx.payload or {}
        current = str(p.get("challan_no") or "").strip()
        if current and current != req.challan_no and not req.override:
            continue
        next_payload = {**p, "challan_no": req.challan_no, "challan_tag_source": "manual"}
        next_payload = _append_challan_audit(
            next_payload,
            "manual_map_override" if current and current != req.challan_no else "manual_map",
            actor,
            {"transaction_key": tx_key, "previous_challan": current, "challan_no": req.challan_no},
        )
        tx.payload = next_payload
        _log_audit_event(
            db,
            cid,
            event_type="manual_override",
            actor=actor,
            module="challan",
            entity_type="transaction",
            entity_key=tx.record_key,
            status="applied",
            details={"override_type": "challan_mapping", "challan_no": req.challan_no},
            before_values={"challan_no": current},
            after_values={"challan_no": req.challan_no},
        )
        updated += 1
    db.commit()
    return {
        "detail": "Challan mapping updated",
        "updated": updated,
        "missing_transactions": missing,
        "validation": {"status": "success" if not missing else "partial_success", "errors": missing},
    }


@router.post("/challan/merge")
def challan_merge(company_id: int, req: ChallanMergeRequest, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    if req.primary_challan == req.duplicate_challan:
        raise HTTPException(status_code=400, detail="Primary and duplicate challans must be different")
    primary = _find_record(db, cid, "challan", req.primary_challan)
    duplicate = _find_record(db, cid, "challan", req.duplicate_challan)
    if not primary or not duplicate:
        raise HTTPException(status_code=404, detail="One or more challans not found")
    actor = _user_actor(user)
    moved = 0
    for tx in _list_records(db, cid, "transaction"):
        p = tx.payload or {}
        if str(p.get("challan_no") or "").strip() != req.duplicate_challan:
            continue
        tx.payload = _append_challan_audit(
            {**p, "challan_no": req.primary_challan, "challan_tag_source": "manual"},
            "merge_reassignment",
            actor,
            {"from": req.duplicate_challan, "to": req.primary_challan, "transaction_key": tx.record_key},
        )
        moved += 1
    duplicate.payload = _append_challan_audit(
        {**(duplicate.payload or {}), "status": "merged", "merged_into": req.primary_challan},
        "duplicate_merged",
        actor,
        {"merged_into": req.primary_challan},
    )
    primary.payload = _append_challan_audit(
        {**(primary.payload or {}), "status": "active"},
        "duplicate_absorbed",
        actor,
        {"merged_from": req.duplicate_challan},
    )
    db.commit()
    return {"detail": "Duplicate challan merged", "moved_mappings": moved, "primary_challan": req.primary_challan, "duplicate_challan": req.duplicate_challan}


@router.post("/challan/manual-upload")
def challan_manual_upload(
    company_id: int,
    req: ChallanManualUploadRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    challan_no = str(req.challan_no or "").strip()
    if not challan_no:
        raise HTTPException(status_code=400, detail="Challan number is required")
    amount_paid = round(_safe_float(req.amount_paid), 2)
    payload_update = {
        "challan_no": challan_no,
        "bsr_code": str(req.bsr_code or "").strip(),
        "deposit_date": str(req.deposit_date or "").strip(),
        "amount_paid": amount_paid,
        "source": "manual",
        "status": "active",
        "created_from": "manual_upload",
        "remarks": str(req.remarks or "").strip(),
    }
    existing = _find_record(db, cid, "challan", challan_no)
    if existing:
        existing.payload = _append_challan_audit(
            {
                **(existing.payload or {}),
                **{k: v for k, v in payload_update.items() if v not in {"", None}},
            },
            "manual_upload_update",
            actor,
            {"challan_no": challan_no},
        )
        existing.amount = amount_paid
        detail = "Manual challan updated"
    else:
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type="challan",
                record_key=challan_no,
                payload=_append_challan_audit(
                    payload_update,
                    "manual_upload_create",
                    actor,
                    {"challan_no": challan_no},
                ),
                amount=amount_paid,
                notes="Manual challan upload",
                status="active",
            ),
        )
        detail = "Manual challan created"

    _log_audit_event(
        db,
        cid,
        event_type="challan_manual_upload",
        actor=actor,
        module="challan",
        entity_type="challan",
        entity_key=challan_no,
        status="saved",
        details={
            "bsr_code": payload_update["bsr_code"],
            "deposit_date": payload_update["deposit_date"],
            "amount_paid": amount_paid,
        },
    )
    db.commit()
    return {"detail": detail, "challan_no": challan_no, "amount_paid": amount_paid}


@router.post("/challan/books-payment/{ledger_record_key}/action")
def challan_books_payment_action(
    ledger_record_key: str,
    company_id: int,
    req: ChallanBooksPaymentActionRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    ledger = _find_record(db, cid, "ledger_entry", ledger_record_key)
    if not ledger:
        raise HTTPException(status_code=404, detail="Ledger payment entry not found")
    payload = dict(ledger.payload or {})
    now_iso = datetime.utcnow().isoformat()
    remarks = str(req.remarks or "").strip()

    if req.action == "manual_challan":
        challan_no = _first_non_empty(
            req.challan_no,
            payload.get("challan_no"),
            payload.get("reference"),
            payload.get("ref_no"),
            payload.get("voucher_no"),
        )
        if not challan_no:
            raise HTTPException(status_code=400, detail="Challan number is required for manual upload")
        amount_paid = round(
            _safe_float(req.amount_paid, abs(_safe_float(payload.get("amount", ledger.amount)))),
            2,
        )
        challan_payload = {
            "challan_no": challan_no,
            "bsr_code": _first_non_empty(req.bsr_code, payload.get("bsr_code")),
            "deposit_date": _first_non_empty(req.deposit_date, payload.get("voucher_date"), payload.get("date"), payload.get("accounting_date")),
            "amount_paid": amount_paid,
            "source": "manual",
            "status": "active",
            "created_from": "books_payment_reconciliation",
            "remarks": remarks,
        }
        existing_challan = _find_record(db, cid, "challan", challan_no)
        if existing_challan:
            existing_challan.payload = _append_challan_audit(
                {
                    **(existing_challan.payload or {}),
                    **{k: v for k, v in challan_payload.items() if v not in {"", None}},
                },
                "manual_upload_from_books_payment",
                actor,
                {"ledger_record_key": ledger_record_key},
            )
            existing_challan.amount = amount_paid
        else:
            _upsert_record(
                db,
                cid,
                TdsUpsert(
                    record_type="challan",
                    record_key=challan_no,
                    payload=_append_challan_audit(
                        challan_payload,
                        "manual_upload_from_books_payment",
                        actor,
                        {"ledger_record_key": ledger_record_key},
                    ),
                    amount=amount_paid,
                    notes="Created from books payment reconciliation",
                    status="active",
                ),
            )
        payload.update(
            {
                "challan_no": challan_no,
                "challan_reco_status": "manual_challan_added",
                "challan_reco_action": "manual_challan",
                "challan_reco_remarks": remarks,
                "challan_reco_by": actor,
                "challan_reco_at": now_iso,
            }
        )
        detail = "Manual challan details saved and linked to books payment entry"
    else:
        reason = remarks or "Marked as misclassified in challan reconciliation"
        payload.update(
            {
                "manual_classification": "others",
                "manual_classification_reason": reason,
                "manual_classification_by": actor,
                "manual_classification_at": now_iso,
                "challan_reco_status": "marked_misclassified",
                "challan_reco_action": "mark_misclassified",
                "challan_reco_remarks": reason,
                "challan_reco_by": actor,
                "challan_reco_at": now_iso,
            }
        )
        detail = "Books payment entry marked as misclassified"

    ledger.payload = payload
    ledger.updated_at = datetime.utcnow()
    _log_audit_event(
        db,
        cid,
        event_type="challan_books_payment_action",
        actor=actor,
        module="challan",
        entity_type="ledger_entry",
        entity_key=ledger_record_key,
        status="applied",
        details={
            "action": req.action,
            "remarks": remarks,
            "challan_no": payload.get("challan_no"),
        },
    )
    db.commit()
    return {"detail": detail, "record_key": ledger_record_key, "action": req.action}


@router.get("/challan/summary")
def challan_summary(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    snapshot = _build_challan_management_extended_snapshot(db, cid)
    return {
        "rows": snapshot["rows"],
        "summary": snapshot["summary"],
        "traces_conso_challans": snapshot["traces_conso_challans"],
        "books_not_in_nsdl": snapshot["books_not_in_nsdl"],
        "nsdl_not_in_books": snapshot["nsdl_not_in_books"],
        "opening_closing_reconciliation": snapshot["opening_closing_reconciliation"],
        # Backward compatible aliases retained for older consumers.
        "books_not_in_traces": snapshot["books_not_in_nsdl"],
        "traces_not_in_books": snapshot["nsdl_not_in_books"],
    }


@router.get("/ledger/summary")
def ledger_summary(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
    classification: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    voucher: str | None = None,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    reconciliation_status: str | None = None,
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    ledgers = _list_records(db, cid, "ledger_entry")
    movement = {"opening": 0.0, "deduction": 0.0, "payment": 0.0, "transfer": 0.0, "adjustment": 0.0, "others": 0.0}
    opening_balance = 0.0
    total_adjustments = 0.0
    unreconciled_amount = 0.0
    rows: list[dict[str, Any]] = []
    mismatches: list[dict[str, Any]] = []
    filter_from = _parse_ledger_date(from_date)
    filter_to = _parse_ledger_date(to_date)

    for idx, row in enumerate(ledgers, start=1):
        p = row.payload or {}
        auto_classification = _classify_ledger_entry(p)
        manual_classification = str(p.get("manual_classification") or "").strip().lower()
        final_classification = manual_classification or auto_classification
        if final_classification not in movement:
            final_classification = "others"

        voucher_date = str(p.get("voucher_date") or p.get("date") or "")
        parsed_date = _parse_ledger_date(voucher_date)
        if filter_from and parsed_date and parsed_date < filter_from:
            continue
        if filter_to and parsed_date and parsed_date > filter_to:
            continue

        voucher_no = str(p.get("voucher_no") or p.get("voucher_number") or p.get("reference") or row.record_key)
        vendor_name = str(p.get("vendor") or p.get("vendor_name") or p.get("party_name") or "")
        row_pan = _normalize_pan(p.get("pan") or p.get("vendor_pan"))
        row_section = str(p.get("section") or "")
        narration = str(p.get("narration") or "")

        if classification and _normalize_key(classification) != _normalize_key(final_classification):
            continue
        if voucher and _normalize_key(voucher) not in _normalize_key(voucher_no):
            continue
        if pan and _normalize_key(pan) not in _normalize_key(row_pan):
            continue
        if vendor and _normalize_key(vendor) not in _normalize_key(vendor_name):
            continue
        if section and _normalize_key(section) != _normalize_key(row_section):
            continue

        amount = _safe_float(p.get("amount", row.amount))
        movement[final_classification] += amount
        opening_balance += amount if final_classification == "opening" else 0.0
        total_adjustments += amount if final_classification == "adjustment" else 0.0

        expected_match = _safe_float(p.get("expected_match_amount"), amount)
        difference = round(amount - expected_match, 2)
        matching_status = "matched" if abs(difference) <= 1 else "unmatched"
        adjustment_status = "adjusted" if final_classification == "adjustment" or abs(difference) > 1 else "none"
        closing_component = amount if final_classification in {"opening", "deduction", "transfer", "adjustment"} else -amount
        entry_reconciliation_status = "reconciled" if matching_status == "matched" else "unreconciled"
        if reconciliation_status and _normalize_key(reconciliation_status) != _normalize_key(entry_reconciliation_status):
            continue
        if entry_reconciliation_status == "unreconciled":
            unreconciled_amount += abs(amount)
            mismatches.append(
                {
                    "record_key": row.record_key,
                    "voucher_no": voucher_no,
                    "difference": difference,
                    "amount": round(amount, 2),
                    "expected_match_amount": round(expected_match, 2),
                }
            )

        rows.append(
            {
                "record_key": row.record_key,
                "sequence": idx,
                "voucher_no": voucher_no,
                "voucher_date": voucher_date,
                "narration": narration,
                "amount": round(amount, 2),
                "auto_classification": auto_classification,
                "classification": final_classification,
                "manual_override": bool(manual_classification),
                "override_reason": str(p.get("manual_classification_reason") or ""),
                "override_by": str(p.get("manual_classification_by") or ""),
                "override_at": str(p.get("manual_classification_at") or ""),
                "pan": row_pan,
                "vendor": vendor_name,
                "section": row_section,
                "matching_status": matching_status,
                "adjustment_status": adjustment_status,
                "reconciliation_status": entry_reconciliation_status,
                "balance_effect": round(closing_component, 2),
            }
        )

    closing_balance = opening_balance + movement["deduction"] - movement["payment"] + movement["transfer"] + movement["adjustment"]
    computed_total = opening_balance + movement["deduction"] + movement["transfer"] + movement["adjustment"] - movement["payment"]
    balance_mismatch = round(closing_balance - computed_total, 2)
    validation_errors: list[dict[str, Any]] = []
    if abs(balance_mismatch) > 0.01:
        validation_errors.append({"code": "BALANCE_MISMATCH", "message": "Closing balance mismatch detected", "difference": balance_mismatch})
    if not rows:
        validation_errors.append({"code": "NO_DATA", "message": "No ledger records found for selected filters"})

    return {
        "count": len(rows),
        "classification": movement,
        "summary_cards": {
            "opening_balance": round(opening_balance, 2),
            "total_deductions": round(movement["deduction"], 2),
            "total_payments": round(movement["payment"], 2),
            "total_transfers": round(movement["transfer"], 2),
            "total_adjustments": round(total_adjustments, 2),
            "closing_balance": round(closing_balance, 2),
            "unreconciled_amount": round(unreconciled_amount, 2),
        },
        "balance_summary": {
            "opening_balance": round(opening_balance, 2),
            "deductions": round(movement["deduction"], 2),
            "payments": round(movement["payment"], 2),
            "transfers": round(movement["transfer"], 2),
            "adjustments": round(movement["adjustment"], 2),
            "closing_balance": round(closing_balance, 2),
            "balance_mismatch": round(balance_mismatch, 2),
        },
        "unreconciled_entries": mismatches[:250],
        "records": rows[:500],
        "adjustment_details": [r for r in rows if r["classification"] == "adjustment"][:250],
        "validation_errors": validation_errors,
        "filters": {
            "applied": {
                "classification": classification or "",
                "from_date": from_date or "",
                "to_date": to_date or "",
                "voucher": voucher or "",
                "pan": pan or "",
                "vendor": vendor or "",
                "section": section or "",
                "reconciliation_status": reconciliation_status or "",
            }
        },
    }


def _accounted_tds_ledger_names(row: dict[str, Any]) -> list[str]:
    explicit = row.get("tds_ledger_names")
    if isinstance(explicit, list):
        return [str(item or "").strip() for item in explicit if str(item or "").strip()]
    text = str(row.get("tds_ledger_name") or "").strip()
    if not text:
        return []
    return [part.strip() for part in text.split(",") if part.strip()]


def _is_tds_ledger_in_mapped_scope(
    mapped_ledgers: dict[str, set[str]],
    ledger_name: Any,
    branch: Any,
) -> bool:
    if not mapped_ledgers:
        return False
    ledger_key = _normalize_key(ledger_name)
    if not ledger_key:
        return False
    mapped_branches = mapped_ledgers.get(ledger_key)
    if not mapped_branches:
        return False
    if "" in mapped_branches:
        return True
    branch_key = _normalize_key(branch)
    if not branch_key:
        return False
    return branch_key in mapped_branches


def _filter_accounted_rows_to_mapped_ledgers(
    rows: list[dict[str, Any]],
    mapped_ledgers: dict[str, set[str]],
) -> list[dict[str, Any]]:
    filtered: list[dict[str, Any]] = []
    for row in rows:
        mapped_names = [
            name
            for name in _accounted_tds_ledger_names(row)
            if _is_tds_ledger_in_mapped_scope(mapped_ledgers, name, row.get("branch"))
        ]
        if not mapped_names:
            continue
        filtered_row = dict(row)
        filtered_row["tds_ledger_names"] = mapped_names
        filtered_row["tds_ledger_name"] = ", ".join(mapped_names)
        filtered.append(filtered_row)
    return filtered


def _filter_accounted_balance_rows_to_mapped_ledgers(
    rows: list[dict[str, Any]],
    mapped_ledgers: dict[str, set[str]],
) -> list[dict[str, Any]]:
    filtered: list[dict[str, Any]] = []
    for row in rows:
        if _is_tds_ledger_in_mapped_scope(mapped_ledgers, row.get("tds_ledger_name"), row.get("branch")):
            filtered.append(dict(row))
    return filtered


def _compact_accounted_deducted_row(
    row: dict[str, Any],
    *,
    include_without_expense_fields: bool,
) -> dict[str, Any]:
    compact = dict(row)
    if "without_expense_candidates" in compact:
        compact.pop("without_expense_candidates", None)
    if include_without_expense_fields:
        return compact
    for key in (
        "manual_voucher_type",
        "manual_voucher_no",
        "transaction_map",
        "mapped_nature_of_expense",
        "mapped_taxable_value",
        "mapped_gst_total",
        "mapped_invoice_value",
        "without_expense_record_key",
        "without_expense_action",
        "expense_tag",
        "invoice_no",
    ):
        compact.pop(key, None)
    return compact


def _is_accounted_deducted_mismatch_row(row: dict[str, Any], tolerance: float = 1.0) -> bool:
    status = _normalize_key(row.get("match_status"))
    if status:
        return status == "mismatch"
    return abs(_safe_float(row.get("party_amount_difference"))) > tolerance


def _accounted_row_matches_filters(
    row: dict[str, Any],
    financial_year: str,
    month: str,
    branch: str,
    tds_ledger_name: str,
) -> bool:
    if financial_year and _normalize_financial_year_label(row.get("financial_year")) != financial_year:
        return False
    row_month = str(row.get("month_bucket") or "").strip().lower()
    if month != "all" and row_month != month:
        return False
    row_branch = _normalize_key(row.get("branch"))
    if branch and row_branch != _normalize_key(branch):
        return False
    if tds_ledger_name:
        tds_names = {_normalize_key(name) for name in _accounted_tds_ledger_names(row) if _normalize_key(name)}
        if _normalize_key(tds_ledger_name) not in tds_names:
            return False
    return True


def _accounted_balance_row_matches_filters(
    row: dict[str, Any],
    financial_year: str,
    month: str,
    branch: str,
    tds_ledger_name: str,
) -> bool:
    if financial_year and _normalize_financial_year_label(row.get("financial_year")) != financial_year:
        return False
    row_branch = _normalize_key(row.get("branch"))
    if branch and row_branch != _normalize_key(branch):
        return False
    row_ledger = _normalize_key(row.get("tds_ledger_name"))
    if tds_ledger_name and row_ledger != _normalize_key(tds_ledger_name):
        return False
    return True


def _compact_opening_closing_reconciliation(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {}

    opening = payload.get("opening") or {}
    closing = payload.get("closing") or {}
    balance_validation = payload.get("balance_validation") or {}
    balance_rows = balance_validation.get("rows") or []

    return {
        "ledger_entry_count": int(payload.get("ledger_entry_count") or 0),
        "opening": {
            "combined_opening_entries": {
                "count": int(((opening.get("combined_opening_entries") or {}).get("count")) or 0),
                "amount": round(_safe_float(((opening.get("combined_opening_entries") or {}).get("amount"))), 2),
            },
            "adjustments": {
                "count": int(((opening.get("adjustments") or {}).get("count")) or 0),
                "amount": round(_safe_float(((opening.get("adjustments") or {}).get("amount"))), 2),
            },
            "balance_carried_forward": round(_safe_float(opening.get("balance_carried_forward")), 2),
            "books_opening_balance": round(_safe_float(opening.get("books_opening_balance")), 2),
            "difference_vs_books": round(_safe_float(opening.get("difference_vs_books")), 2),
        },
        "closing": {
            "tds_deducted_for_period": {
                "count": int(((closing.get("tds_deducted_for_period") or {}).get("count")) or 0),
                "amount": round(_safe_float(((closing.get("tds_deducted_for_period") or {}).get("amount"))), 2),
            },
            "tds_paid": {
                "count": int(((closing.get("tds_paid") or {}).get("count")) or 0),
                "amount": round(_safe_float(((closing.get("tds_paid") or {}).get("amount"))), 2),
            },
            "transfers": {
                "count": int(((closing.get("transfers") or {}).get("count")) or 0),
                "amount": round(_safe_float(((closing.get("transfers") or {}).get("amount"))), 2),
            },
            "adjustments": {
                "count": int(((closing.get("adjustments") or {}).get("count")) or 0),
                "amount": round(_safe_float(((closing.get("adjustments") or {}).get("amount"))), 2),
            },
            "final_ledger_balance": round(_safe_float(closing.get("final_ledger_balance")), 2),
            "books_closing_balance": round(_safe_float(closing.get("books_closing_balance")), 2),
            "difference_vs_books": round(_safe_float(closing.get("difference_vs_books")), 2),
        },
        "balance_validation": {
            "rows_count": len(balance_rows) if isinstance(balance_rows, list) else 0,
            "books_opening_balance": round(_safe_float(balance_validation.get("books_opening_balance")), 2),
            "books_closing_balance": round(_safe_float(balance_validation.get("books_closing_balance")), 2),
        },
    }


def _accounted_response_cache_key(
    company_id: int,
    *,
    signature: tuple[Any, ...],
    financial_year: str,
    tax_year: str,
    month: str,
    branch: str,
    tds_ledger_name: str,
    table: str,
    deducted_subview: str,
    tolerance: float,
    fast_mode: bool,
    include_opening_closing: bool,
    include_rows: bool,
) -> tuple[Any, ...]:
    return (
        company_id,
        bool(fast_mode),
        bool(include_opening_closing),
        bool(include_rows),
        round(float(tolerance or 0), 4),
        _normalize_financial_year_label(financial_year),
        _normalize_financial_year_label(tax_year),
        str(month or "all").strip().lower(),
        _normalize_key(branch),
        _normalize_key(tds_ledger_name),
        table if table in {"deducted", "paid", "reconciliation", "all"} else "all",
        deducted_subview if deducted_subview in {"all", "with_expense_party", "with_expense_without_party", "without_expense", "final"} else "all",
        signature,
    )


def _get_accounted_response_cached(cache_key: tuple[Any, ...]) -> dict[str, Any] | None:
    with ACCOUNTED_RESPONSE_CACHE_LOCK:
        cached_entry = ACCOUNTED_RESPONSE_CACHE.get(cache_key)
        if not cached_entry:
            return None
        cached_at = cached_entry.get("cached_at")
        if not isinstance(cached_at, datetime):
            ACCOUNTED_RESPONSE_CACHE.pop(cache_key, None)
            return None
        if (datetime.utcnow() - cached_at).total_seconds() > ACCOUNTED_RESPONSE_CACHE_TTL_SECONDS:
            ACCOUNTED_RESPONSE_CACHE.pop(cache_key, None)
            return None
        response = cached_entry.get("response")
        return response if isinstance(response, dict) else None


def _store_accounted_response_cached(cache_key: tuple[Any, ...], response: dict[str, Any]) -> None:
    with ACCOUNTED_RESPONSE_CACHE_LOCK:
        if len(ACCOUNTED_RESPONSE_CACHE) >= ACCOUNTED_RESPONSE_CACHE_MAX_ENTRIES:
            oldest_key = min(
                ACCOUNTED_RESPONSE_CACHE,
                key=lambda key: ACCOUNTED_RESPONSE_CACHE[key].get("cached_at") or datetime.min,
            )
            ACCOUNTED_RESPONSE_CACHE.pop(oldest_key, None)
        ACCOUNTED_RESPONSE_CACHE[cache_key] = {
            "cached_at": datetime.utcnow(),
            "response": response,
        }


def _build_tds_accounted_response(
    db: Session,
    company_id: int,
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    table: Literal["deducted", "paid", "reconciliation", "all"] = "all",
    deducted_subview: Literal["all", "with_expense_party", "with_expense_without_party", "without_expense", "final"] = "all",
    tolerance: float = 1.0,
    fast_mode: bool = False,
    include_opening_closing: bool = False,
    include_rows: bool = True,
) -> dict[str, Any]:
    response_cache_key: tuple[Any, ...] | None = None
    enforce_explicit_tds_mapping = db is not None and hasattr(db, "query")
    if db is not None:
        signature = _accounted_snapshot_signature(db, company_id)
        response_cache_key = _accounted_response_cache_key(
            company_id,
            signature=signature,
            financial_year=financial_year,
            tax_year=tax_year,
            month=month,
            branch=branch,
            tds_ledger_name=tds_ledger_name,
            table=table,
            deducted_subview=deducted_subview,
            tolerance=tolerance,
            fast_mode=fast_mode,
            include_opening_closing=include_opening_closing,
            include_rows=include_rows,
        )
        cached_response = _get_accounted_response_cached(response_cache_key)
        if cached_response is not None:
            return cached_response

    mapped_tds_ledgers: dict[str, set[str]] = {}
    mapped_tds_payable_count = 0
    if enforce_explicit_tds_mapping:
        mapped_tds_ledgers = _tds_payable_mapping_index(db, company_id)
        mapped_tds_payable_count = sum(len(branches) for branches in mapped_tds_ledgers.values())

    requested_fy = _normalize_financial_year_label(financial_year or tax_year)
    selected_fy = requested_fy if requested_fy else ""
    selected_month = str(month or "all").strip().lower() or "all"
    if selected_month != "all" and not re.fullmatch(r"\d{4}-\d{2}", selected_month):
        selected_month = "all"
    selected_branch = str(branch or "").strip()
    selected_tds_ledger_name = str(tds_ledger_name or "").strip()
    active_table = table if table in {"deducted", "paid", "reconciliation", "all"} else "all"
    requested_deducted_subview = (
        deducted_subview
        if deducted_subview in {"all", "with_expense_party", "with_expense_without_party", "without_expense", "final"}
        else "all"
    )
    effective_deducted_subview = requested_deducted_subview if active_table in {"deducted", "all"} else "all"
    now = datetime.utcnow()
    current_fy_start = now.year if now.month >= 4 else now.year - 1
    fallback_tax_years = [f"{year}-{str(year + 1)[-2:]}" for year in range(2024, max(2024, current_fy_start) + 1)]

    if enforce_explicit_tds_mapping and mapped_tds_payable_count <= 0:
        opening_closing_payload: dict[str, Any] = {}
        if not include_opening_closing:
            opening_closing_payload = _compact_opening_closing_reconciliation(opening_closing_payload)
        response = {
            "filters": {
                "financial_year": selected_fy,
                "tax_year": selected_fy,
                "assessment_year": _assessment_year_from_financial_year(selected_fy),
                "month": selected_month,
                "branch": selected_branch,
                "tds_ledger_name": selected_tds_ledger_name,
                "table": active_table,
            },
            "options": {
                "financial_years": [],
                "tax_years": fallback_tax_years,
                "months": [{"value": "all", "label": "All Months"}],
                "branches": [],
                "tds_ledger_names": [],
            },
            "summary": {
                "opening_balance": 0.0,
                "opening_balance_calculated": 0.0,
                "uploaded_opening_balance": 0.0,
                "tds_deducted_total": 0.0,
                "total_tds_deducted": 0.0,
                "tds_paid_total": 0.0,
                "total_tds_paid": 0.0,
                "calculated_closing_balance": 0.0,
                "closing_balance_calculated": 0.0,
                "uploaded_closing_balance": 0.0,
                "closing_difference_vs_uploaded": 0.0,
                "difference": 0.0,
                "closing_balance_matches_uploaded": True,
                "reconciliation_status": "Matched",
                "deducted_count": 0,
                "deducted_with_expense_count": 0,
                "deducted_with_expense_without_party_count": 0,
                "deducted_without_expense_count": 0,
                "deducted_final_count": 0,
                "paid_count": 0,
                "reconciliation_count": 0,
                "active_count": 0,
            },
            "deducted_rows": [],
            "deducted_with_expense_rows": [],
            "deducted_with_expense_without_party_rows": [],
            "deducted_without_expense_rows": [],
            "deducted_final_rows": [],
            "paid_rows": [],
            "reconciliation_rows": [],
            "opening_balance_details": [],
            "uploaded_closing_balance_details": [],
            "rows": [],
            "opening_closing_reconciliation": opening_closing_payload,
            "meta": {
                "fast_mode": bool(fast_mode),
                "deducted_subview": effective_deducted_subview,
                "tds_payable_mapping_required": True,
                "tds_payable_mapping_count": 0,
                "tds_payable_mapping_missing": True,
                "tds_payable_mapping_message": TDS_ACCOUNTED_MAPPING_REQUIRED_MESSAGE,
            },
        }
        if response_cache_key is not None:
            _store_accounted_response_cached(response_cache_key, response)
        return response

    if enforce_explicit_tds_mapping:
        try:
            snapshot = _build_tds_accounted_snapshot(
                db,
                company_id,
                fast_mode=fast_mode,
                mapped_tds_ledgers=mapped_tds_ledgers,
            )
        except TypeError as exc:
            # Test suites may monkeypatch the helper with a legacy signature.
            if "mapped_tds_ledgers" not in str(exc):
                raise
            snapshot = _build_tds_accounted_snapshot(db, company_id, fast_mode=fast_mode)
    else:
        snapshot = _build_tds_accounted_snapshot(db, company_id, fast_mode=fast_mode)
    deducted_rows_all = list(snapshot.get("deducted_rows") or [])
    paid_rows_all = list(snapshot.get("paid_rows") or [])
    balance_rows_all = list(snapshot.get("balance_rows") or [])

    if enforce_explicit_tds_mapping:
        deducted_rows_all = _filter_accounted_rows_to_mapped_ledgers(deducted_rows_all, mapped_tds_ledgers)
        paid_rows_all = _filter_accounted_rows_to_mapped_ledgers(paid_rows_all, mapped_tds_ledgers)
        balance_rows_all = _filter_accounted_balance_rows_to_mapped_ledgers(balance_rows_all, mapped_tds_ledgers)

    available_fys = list(snapshot.get("financial_years") or [])
    tax_year_options = available_fys if available_fys else fallback_tax_years

    rows_for_months = [
        *[row for row in deducted_rows_all if not selected_fy or _normalize_financial_year_label(row.get("financial_year")) == selected_fy],
        *[row for row in paid_rows_all if not selected_fy or _normalize_financial_year_label(row.get("financial_year")) == selected_fy],
        *[row for row in balance_rows_all if not selected_fy or _normalize_financial_year_label(row.get("financial_year")) == selected_fy],
    ]
    month_values = sorted(
        {
            str(row.get("month_bucket") or "").strip()
            for row in rows_for_months
            if str(row.get("month_bucket") or "").strip()
        },
        key=_month_sort_key,
    )
    if selected_month != "all" and selected_month not in {value.lower() for value in month_values}:
        selected_month = "all"

    branch_values = sorted(
        {
            str(value or "").strip()
            for value in (
                list(snapshot.get("branches") or [])
                + [row.get("branch") for row in deducted_rows_all]
                + [row.get("branch") for row in paid_rows_all]
                + [row.get("branch") for row in balance_rows_all]
            )
            if str(value or "").strip()
        }
    )
    if selected_branch and _normalize_key(selected_branch) not in {_normalize_key(item) for item in branch_values}:
        selected_branch = ""

    tds_ledger_value_sources: list[Any] = []
    if not enforce_explicit_tds_mapping:
        tds_ledger_value_sources.extend(list(snapshot.get("tds_ledger_names") or []))
    tds_ledger_value_sources.extend([row.get("tds_ledger_name") for row in deducted_rows_all])
    tds_ledger_value_sources.extend([row.get("tds_ledger_name") for row in paid_rows_all])
    tds_ledger_value_sources.extend([row.get("tds_ledger_name") for row in balance_rows_all])
    tds_ledger_values = sorted(
        {
            str(value or "").strip()
            for value in tds_ledger_value_sources
            if str(value or "").strip()
        }
    )
    if selected_tds_ledger_name and _normalize_key(selected_tds_ledger_name) not in {_normalize_key(item) for item in tds_ledger_values}:
        selected_tds_ledger_name = ""

    deducted_rows = [
        row for row in deducted_rows_all
        if _accounted_row_matches_filters(
            row,
            selected_fy,
            selected_month,
            selected_branch,
            selected_tds_ledger_name,
        )
    ]
    paid_rows = [
        row for row in paid_rows_all
        if _accounted_row_matches_filters(
            row,
            selected_fy,
            selected_month,
            selected_branch,
            selected_tds_ledger_name,
        )
    ]
    balance_rows = [
        row for row in balance_rows_all
        if _accounted_balance_row_matches_filters(
            row,
            selected_fy,
            selected_month,
            selected_branch,
            selected_tds_ledger_name,
        )
    ]
    if selected_fy and not balance_rows:
        # Fallback: some historical ledger uploads may not persist financial year
        # on balance rows even though they belong to the selected FY.
        balance_rows = [
            row for row in balance_rows_all
            if not _normalize_financial_year_label(row.get("financial_year"))
            and _accounted_balance_row_matches_filters(
                row,
                "",
                selected_month,
                selected_branch,
                selected_tds_ledger_name,
            )
        ]
    opening_balance_details = sorted(
        [
            {
                "branch": str(row.get("branch") or "").strip(),
                "tds_ledger_name": str(row.get("tds_ledger_name") or "").strip(),
                "financial_year": str(row.get("financial_year") or "").strip(),
                # Balance-sheet uploads carry opposite sign convention for accounted view.
                "opening_balance": round(-_safe_float(row.get("opening_balance")), 2),
            }
            for row in balance_rows
            if str(row.get("tds_ledger_name") or "").strip()
        ],
        key=lambda item: (_normalize_key(item.get("branch")), _normalize_key(item.get("tds_ledger_name"))),
    )
    uploaded_closing_balance_details = sorted(
        [
            {
                "branch": str(row.get("branch") or "").strip(),
                "tds_ledger_name": str(row.get("tds_ledger_name") or "").strip(),
                "financial_year": str(row.get("financial_year") or "").strip(),
                # Balance-sheet uploads carry opposite sign convention for accounted view.
                "uploaded_closing_balance": round(-_safe_float(row.get("uploaded_closing_balance")), 2),
            }
            for row in balance_rows
            if str(row.get("tds_ledger_name") or "").strip()
        ],
        key=lambda item: (_normalize_key(item.get("branch")), _normalize_key(item.get("tds_ledger_name"))),
    )

    deducted_totals_by_scope: dict[tuple[str, str], float] = {}
    for row in deducted_rows:
        branch_key = _normalize_key(row.get("branch"))
        tds_amount = _safe_float(row.get("tds_deducted"))
        if abs(tds_amount) <= 1e-9:
            continue
        for ledger_name in _accounted_tds_ledger_names(row):
            ledger_key = _normalize_key(ledger_name)
            if not ledger_key:
                continue
            scope_key = (branch_key, ledger_key)
            deducted_totals_by_scope[scope_key] = deducted_totals_by_scope.get(scope_key, 0.0) + tds_amount

    paid_totals_by_scope: dict[tuple[str, str], float] = {}
    for row in paid_rows:
        branch_key = _normalize_key(row.get("branch"))
        paid_amount = _safe_float(row.get("amount_paid"), _safe_float(row.get("tds_paid_amount")))
        if abs(paid_amount) <= 1e-9:
            continue
        for ledger_name in _accounted_tds_ledger_names(row):
            ledger_key = _normalize_key(ledger_name)
            if not ledger_key:
                continue
            scope_key = (branch_key, ledger_key)
            paid_totals_by_scope[scope_key] = paid_totals_by_scope.get(scope_key, 0.0) + paid_amount

    reconciliation_rows: list[dict[str, Any]] = []
    for balance_row in balance_rows:
        current_branch = str(balance_row.get("branch") or "").strip()
        current_ledger = str(balance_row.get("tds_ledger_name") or "").strip()
        branch_key = _normalize_key(current_branch)
        ledger_key = _normalize_key(current_ledger)
        scope_key = (branch_key, ledger_key)
        deducted_total = round(deducted_totals_by_scope.get(scope_key, 0.0), 2)
        paid_total = round(paid_totals_by_scope.get(scope_key, 0.0), 2)
        # Balance-sheet uploads carry opposite sign convention for accounted view.
        opening_balance = round(-_safe_float(balance_row.get("opening_balance")), 2)
        uploaded_closing_balance = round(-_safe_float(balance_row.get("uploaded_closing_balance")), 2)
        calculated_closing_balance = round(opening_balance + deducted_total - paid_total, 2)
        difference = round(calculated_closing_balance - uploaded_closing_balance, 2)
        reconciliation_rows.append(
            {
                "branch": current_branch,
                "financial_year": str(balance_row.get("financial_year") or ""),
                "month_bucket": str(balance_row.get("month_bucket") or ""),
                "month_label": _month_label(str(balance_row.get("month_bucket") or "")),
                "tds_ledger_name": current_ledger,
                "opening_balance": opening_balance,
                "total_tds_deducted": deducted_total,
                "total_tds_paid": paid_total,
                "calculated_closing_balance": calculated_closing_balance,
                "uploaded_closing_balance": uploaded_closing_balance,
                "difference": difference,
                "reconciliation_status": "Matched" if abs(difference) <= tolerance else "Mismatch",
            }
        )

    total_deducted = round(sum(_safe_float(row.get("tds_deducted")) for row in deducted_rows), 2)
    total_paid = round(sum(_safe_float(row.get("amount_paid"), _safe_float(row.get("tds_paid_amount"))) for row in paid_rows), 2)
    opening_balance_total = round(sum(_safe_float(row.get("opening_balance")) for row in reconciliation_rows), 2)
    uploaded_closing_total = round(sum(_safe_float(row.get("uploaded_closing_balance")) for row in reconciliation_rows), 2)
    calculated_closing_total = round(opening_balance_total + total_deducted - total_paid, 2)
    closing_difference = round(calculated_closing_total - uploaded_closing_total, 2)
    closing_match = abs(closing_difference) <= tolerance
    reconciliation_status = "Matched" if closing_match else "Mismatch"

    active_table = table if table in {"deducted", "paid", "reconciliation", "all"} else "all"
    include_deducted = active_table in {"deducted", "all"}
    include_paid = active_table in {"paid", "all"}
    include_reconciliation = active_table in {"reconciliation", "all"}
    requested_deducted_subview = (
        deducted_subview
        if deducted_subview in {"all", "with_expense_party", "with_expense_without_party", "without_expense", "final"}
        else "all"
    )
    effective_deducted_subview = requested_deducted_subview if include_deducted else "all"
    include_deducted_with_expense_rows = include_deducted and effective_deducted_subview in {"all", "with_expense_party"}
    include_deducted_with_expense_without_party_rows = include_deducted and effective_deducted_subview in {"all", "with_expense_without_party"}
    include_deducted_without_expense_rows = include_deducted and effective_deducted_subview in {"all", "without_expense"}
    include_deducted_final_rows = include_deducted and effective_deducted_subview in {"all", "final"}
    include_without_expense_tags = include_deducted and effective_deducted_subview in {"all", "without_expense", "final"}

    without_tag_by_record_key: dict[str, dict[str, Any]] = {}
    without_tag_by_voucher_key: dict[str, dict[str, Any]] = {}
    if include_without_expense_tags:
        without_tag_by_record_key, without_tag_by_voucher_key = _load_accounted_without_expense_tag_index(db, company_id)

    deducted_with_expense_rows: list[dict[str, Any]] = []
    deducted_with_expense_without_party_rows: list[dict[str, Any]] = []
    deducted_without_expense_rows: list[dict[str, Any]] = []
    deducted_final_rows: list[dict[str, Any]] = []
    deducted_with_expense_count = 0
    deducted_with_expense_without_party_count = 0
    deducted_without_expense_count = 0

    for row in deducted_rows:
        normalized_row = dict(row)
        merged = normalized_row
        voucher_key = str(normalized_row.get("voucher_key") or "").strip()

        if include_without_expense_tags:
            computed_record_key = _accounted_without_expense_tag_record_key(
                {
                    "voucher_key": voucher_key,
                    "branch": normalized_row.get("branch"),
                    "accounting_date": normalized_row.get("accounting_date"),
                    "voucher_type": normalized_row.get("voucher_type"),
                    "voucher_no": normalized_row.get("voucher_no"),
                    "ref_type": normalized_row.get("ref_type"),
                    "ref_no": normalized_row.get("ref_no"),
                    "party_name": normalized_row.get("party_name"),
                    "tds_ledger_name": normalized_row.get("tds_ledger_name"),
                    "invoice_no": normalized_row.get("ref_no") or normalized_row.get("voucher_no"),
                }
            )
            saved_tag = without_tag_by_record_key.get(_normalize_key(computed_record_key))
            if not saved_tag and voucher_key:
                saved_tag = without_tag_by_voucher_key.get(_normalize_key(voucher_key))
            without_expense_candidates = [
                dict(item)
                for item in (normalized_row.get("without_expense_candidates") or [])
                if isinstance(item, dict)
            ]
            selected_voucher_type = str(
                (saved_tag or {}).get("manual_voucher_type")
                or normalized_row.get("manual_voucher_type")
                or normalized_row.get("voucher_type")
                or ""
            ).strip()
            selected_voucher_no = str(
                (saved_tag or {}).get("manual_voucher_no")
                or normalized_row.get("manual_voucher_no")
                or normalized_row.get("voucher_no")
                or ""
            ).strip()
            selected_transaction_map = str(
                (saved_tag or {}).get("transaction_map")
                or normalized_row.get("transaction_map")
                or ""
            ).strip()
            selected_candidate = _select_without_expense_candidate(
                without_expense_candidates,
                selected_voucher_type,
                selected_voucher_no,
                selected_transaction_map,
            )
            if not selected_transaction_map:
                selected_transaction_map = str((selected_candidate or {}).get("transaction_map") or "").strip()

            saved_mapped_taxable = (saved_tag or {}).get("mapped_taxable_value")
            mapped_taxable_override = (
                round(_safe_float(saved_mapped_taxable), 2)
                if saved_mapped_taxable is not None and str(saved_mapped_taxable).strip() != ""
                else None
            )
            saved_mapped_gst = (saved_tag or {}).get("mapped_gst_total")
            mapped_gst_override = (
                round(_safe_float(saved_mapped_gst), 2)
                if saved_mapped_gst is not None and str(saved_mapped_gst).strip() != ""
                else None
            )
            saved_mapped_invoice = (saved_tag or {}).get("mapped_invoice_value")
            mapped_invoice_override = (
                round(_safe_float(saved_mapped_invoice), 2)
                if saved_mapped_invoice is not None and str(saved_mapped_invoice).strip() != ""
                else None
            )
            mapped_nature = str(
                (saved_tag or {}).get("mapped_nature_of_expense")
                or (selected_candidate or {}).get("nature_of_expense")
                or normalized_row.get("nature_of_transaction_ledger_name")
                or ""
            ).strip()
            mapped_taxable_value = mapped_taxable_override
            if mapped_taxable_value is None:
                mapped_taxable_value = round(
                    _safe_float((selected_candidate or {}).get("taxable_value"), _safe_float(normalized_row.get("taxable_value"))),
                    2,
                )
            mapped_gst_total = mapped_gst_override
            if mapped_gst_total is None:
                mapped_gst_total = round(
                    _safe_float((selected_candidate or {}).get("gst_total"), _safe_float(normalized_row.get("gst_total"))),
                    2,
                )
            mapped_invoice_value = mapped_invoice_override
            if mapped_invoice_value is None:
                mapped_invoice_value = round(
                    _safe_float((selected_candidate or {}).get("invoice_value"), _safe_float(normalized_row.get("invoice_value"))),
                    2,
                )
            mapped_entry_direction = -1 if _safe_float(normalized_row.get("tds_deducted")) < -1e-9 else 1
            mapped_taxable_value = _apply_accounted_direction(mapped_taxable_value, mapped_entry_direction)
            mapped_gst_total = _apply_accounted_direction(mapped_gst_total, mapped_entry_direction)
            mapped_invoice_value = _apply_accounted_direction(mapped_invoice_value, mapped_entry_direction)
            if abs(mapped_invoice_value) <= 1e-9 and (abs(mapped_taxable_value) > 1e-9 or abs(mapped_gst_total) > 1e-9):
                mapped_invoice_value = round(mapped_taxable_value + mapped_gst_total, 2)
            mapped_party_amount_calculated = round(mapped_invoice_value - _safe_float(normalized_row.get("tds_deducted")), 2)
            mapped_party_amount_actual = _apply_accounted_direction(
                _safe_float(normalized_row.get("party_amount_actual")),
                mapped_entry_direction,
            )
            mapped_party_amount_diff = round(mapped_party_amount_calculated - mapped_party_amount_actual, 2)
            mapped_match_status = "Matched" if abs(mapped_party_amount_diff) <= tolerance else "Mismatch"
            merged = {
                **normalized_row,
                "without_expense_record_key": str((saved_tag or {}).get("record_key") or computed_record_key or "").strip(),
                "invoice_no": str(
                    (saved_tag or {}).get("invoice_no")
                    or normalized_row.get("ref_no")
                    or normalized_row.get("voucher_no")
                    or ""
                ).strip(),
                "expense_tag": str(
                    (saved_tag or {}).get("expense_tag")
                    or normalized_row.get("expense_tag")
                    or ""
                ).strip(),
                "manual_voucher_type": selected_voucher_type,
                "manual_voucher_no": selected_voucher_no,
                "transaction_map": selected_transaction_map,
                "without_expense_candidates": without_expense_candidates,
                "mapped_nature_of_expense": mapped_nature,
                "mapped_taxable_value": mapped_taxable_value,
                "mapped_gst_total": mapped_gst_total,
                "mapped_invoice_value": mapped_invoice_value,
                "nature_of_transaction_ledger_name": mapped_nature,
                "taxable_value": mapped_taxable_value,
                "gst_total": mapped_gst_total,
                "invoice_value": mapped_invoice_value,
                "party_amount_calculated": mapped_party_amount_calculated,
                "party_amount_difference": mapped_party_amount_diff,
                "match_status": mapped_match_status,
                "without_expense_action": str(
                    (saved_tag or {}).get("without_expense_action")
                    or normalized_row.get("without_expense_action")
                    or "pending"
                ).strip(),
            }

        has_expense_mapping = bool(str(normalized_row.get("nature_of_transaction_ledger_name") or "").strip())
        has_party_name = bool(str(merged.get("party_name") or normalized_row.get("party_name") or "").strip())
        is_mismatch_row = _is_accounted_deducted_mismatch_row(merged, tolerance)
        if has_expense_mapping:
            if not str(merged.get("expense_tag") or "").strip():
                merged["expense_tag"] = str(merged.get("nature_of_transaction_ledger_name") or "").strip()
            if has_party_name:
                deducted_with_expense_count += 1
                if include_deducted_with_expense_rows:
                    deducted_with_expense_rows.append(merged)
            else:
                deducted_with_expense_without_party_count += 1
                if include_deducted_with_expense_without_party_rows:
                    deducted_with_expense_without_party_rows.append(merged)
        elif is_mismatch_row:
            deducted_without_expense_count += 1
            if include_deducted_without_expense_rows:
                deducted_without_expense_rows.append(merged)
        if include_deducted_final_rows:
            deducted_final_rows.append(merged)

    deducted_rows_payload: list[dict[str, Any]] = []
    if include_deducted:
        if effective_deducted_subview == "with_expense_party":
            deducted_rows_payload = deducted_with_expense_rows
        elif effective_deducted_subview == "with_expense_without_party":
            deducted_rows_payload = deducted_with_expense_without_party_rows
        elif effective_deducted_subview == "without_expense":
            deducted_rows_payload = deducted_without_expense_rows
        elif effective_deducted_subview == "final":
            deducted_rows_payload = deducted_final_rows
        else:
            deducted_rows_payload = deducted_rows

    include_without_expense_payload_fields = effective_deducted_subview in {"without_expense", "final"}
    deducted_rows_payload_compact = [
        _compact_accounted_deducted_row(row, include_without_expense_fields=include_without_expense_payload_fields)
        for row in deducted_rows_payload
    ]
    deducted_with_expense_rows_compact = [
        _compact_accounted_deducted_row(row, include_without_expense_fields=False)
        for row in deducted_with_expense_rows
    ]
    deducted_with_expense_without_party_rows_compact = [
        _compact_accounted_deducted_row(row, include_without_expense_fields=False)
        for row in deducted_with_expense_without_party_rows
    ]
    deducted_without_expense_rows_compact = [
        _compact_accounted_deducted_row(row, include_without_expense_fields=True)
        for row in deducted_without_expense_rows
    ]
    deducted_final_rows_compact = [
        _compact_accounted_deducted_row(row, include_without_expense_fields=True)
        for row in deducted_final_rows
    ]

    active_count = (
        len(deducted_rows_payload_compact)
        if active_table == "deducted"
        else len(paid_rows)
        if active_table == "paid"
        else len(reconciliation_rows)
        if active_table == "reconciliation"
        else len(deducted_rows_payload_compact) + len(paid_rows)
    )
    active_rows = (
        (
            deducted_rows_payload_compact
            if active_table == "deducted"
            else paid_rows
            if active_table == "paid"
            else reconciliation_rows
            if active_table == "reconciliation"
            else [*deducted_rows_payload_compact, *paid_rows]
        )
        if include_rows
        else []
    )

    opening_closing_payload = snapshot.get("opening_closing_reconciliation") or {}
    if not include_opening_closing:
        opening_closing_payload = _compact_opening_closing_reconciliation(opening_closing_payload)

    response = {
        "filters": {
            "financial_year": selected_fy,
            "tax_year": selected_fy,
            "assessment_year": _assessment_year_from_financial_year(selected_fy),
            "month": selected_month,
            "branch": selected_branch,
            "tds_ledger_name": selected_tds_ledger_name,
            "table": active_table,
        },
        "options": {
            "financial_years": available_fys,
            "tax_years": tax_year_options,
            "months": [{"value": "all", "label": "All Months"}] + [{"value": value, "label": _month_label(value)} for value in month_values],
            "branches": branch_values,
            "tds_ledger_names": tds_ledger_values,
        },
        "summary": {
            "opening_balance": opening_balance_total,
            "opening_balance_calculated": opening_balance_total,
            "uploaded_opening_balance": opening_balance_total,
            "tds_deducted_total": total_deducted,
            "total_tds_deducted": total_deducted,
            "tds_paid_total": total_paid,
            "total_tds_paid": total_paid,
            "calculated_closing_balance": calculated_closing_total,
            "closing_balance_calculated": calculated_closing_total,
            "uploaded_closing_balance": uploaded_closing_total,
            "closing_difference_vs_uploaded": closing_difference,
            "difference": closing_difference,
            "closing_balance_matches_uploaded": closing_match,
            "reconciliation_status": reconciliation_status,
            "deducted_count": len(deducted_rows),
            "deducted_with_expense_count": deducted_with_expense_count,
            "deducted_with_expense_without_party_count": deducted_with_expense_without_party_count,
            "deducted_without_expense_count": deducted_without_expense_count,
            "deducted_final_count": len(deducted_rows),
            "paid_count": len(paid_rows),
            "reconciliation_count": len(reconciliation_rows),
            "active_count": active_count,
        },
        "deducted_rows": deducted_rows_payload_compact if include_deducted else [],
        "deducted_with_expense_rows": deducted_with_expense_rows_compact if include_deducted_with_expense_rows and effective_deducted_subview == "all" else [],
        "deducted_with_expense_without_party_rows": deducted_with_expense_without_party_rows_compact if include_deducted_with_expense_without_party_rows and effective_deducted_subview == "all" else [],
        "deducted_without_expense_rows": deducted_without_expense_rows_compact if include_deducted_without_expense_rows and effective_deducted_subview == "all" else [],
        "deducted_final_rows": deducted_final_rows_compact if include_deducted_final_rows and effective_deducted_subview == "all" else [],
        "paid_rows": paid_rows if include_paid else [],
        "reconciliation_rows": reconciliation_rows if include_reconciliation else [],
        "opening_balance_details": opening_balance_details,
        "uploaded_closing_balance_details": uploaded_closing_balance_details,
        "rows": active_rows,
        "opening_closing_reconciliation": opening_closing_payload,
        "meta": {
            "fast_mode": bool(fast_mode),
            "deducted_subview": effective_deducted_subview if include_deducted else "all",
            "tds_payable_mapping_required": bool(enforce_explicit_tds_mapping),
            "tds_payable_mapping_count": int(mapped_tds_payable_count),
            "tds_payable_mapping_missing": bool(enforce_explicit_tds_mapping and mapped_tds_payable_count <= 0),
            "tds_payable_mapping_message": (
                TDS_ACCOUNTED_MAPPING_REQUIRED_MESSAGE
                if enforce_explicit_tds_mapping and mapped_tds_payable_count <= 0
                else ""
            ),
        },
    }
    if response_cache_key is not None:
        _store_accounted_response_cached(response_cache_key, response)
    return response


@router.get("/accounted/transactions")
def list_tds_accounted_transactions(
    company_id: int,
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    table: Literal["deducted", "paid", "reconciliation", "all"] = "all",
    deducted_subview: Literal["all", "with_expense_party", "with_expense_without_party", "without_expense", "final"] = "all",
    include_opening_closing: bool = False,
    include_rows: bool = True,
    fast: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _build_tds_accounted_response(
        db,
        cid,
        financial_year=financial_year,
        tax_year=tax_year,
        month=month,
        branch=branch,
        tds_ledger_name=tds_ledger_name,
        table=table,
        deducted_subview=deducted_subview,
        fast_mode=bool(fast),
        include_opening_closing=include_opening_closing,
        include_rows=include_rows,
    )


@router.get("/accounted/deducted")
def list_tds_accounted_deducted(
    company_id: int,
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    deducted_subview: Literal["all", "with_expense_party", "with_expense_without_party", "without_expense", "final"] = "all",
    include_opening_closing: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    data = _build_tds_accounted_response(
        db,
        cid,
        financial_year=financial_year,
        tax_year=tax_year,
        month=month,
        branch=branch,
        tds_ledger_name=tds_ledger_name,
        table="deducted",
        deducted_subview=deducted_subview,
        include_opening_closing=include_opening_closing,
    )
    rows = data.get("deducted_final_rows") or data.get("deducted_rows") or []
    return {**data, "count": len(rows), "rows": rows}


@router.get("/accounted/paid")
def list_tds_accounted_paid(
    company_id: int,
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    include_opening_closing: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    data = _build_tds_accounted_response(
        db,
        cid,
        financial_year=financial_year,
        tax_year=tax_year,
        month=month,
        branch=branch,
        tds_ledger_name=tds_ledger_name,
        table="paid",
        include_opening_closing=include_opening_closing,
    )
    return {**data, "count": len(data.get("paid_rows") or []), "rows": data.get("paid_rows") or []}


@router.get("/accounted/reconciliation")
def tds_accounted_reconciliation_summary(
    company_id: int,
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    include_opening_closing: bool = False,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    data = _build_tds_accounted_response(
        db,
        cid,
        financial_year=financial_year,
        tax_year=tax_year,
        month=month,
        branch=branch,
        tds_ledger_name=tds_ledger_name,
        table="reconciliation",
        include_opening_closing=include_opening_closing,
    )
    return {**data, "count": len(data.get("reconciliation_rows") or []), "rows": data.get("reconciliation_rows") or []}


@router.post("/accounted/without-expense-tags/save")
def save_tds_accounted_without_expense_tags(
    company_id: int,
    req: AccountedWithoutExpenseTagSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    received = len(req.rows or [])
    if received == 0:
        return {"detail": "No rows provided", "received": 0, "inserted": 0, "updated": 0, "skipped": 0}

    prepared: list[tuple[str, dict[str, Any]]] = []
    seen_keys: set[str] = set()
    skipped = 0
    skipped_missing_key = 0
    skipped_duplicate_in_request = 0

    for row_input in req.rows:
        normalized = _normalize_accounted_without_expense_tag_payload(row_input.model_dump())
        record_key = _accounted_without_expense_tag_record_key(normalized)
        if not record_key:
            skipped += 1
            skipped_missing_key += 1
            continue
        canonical_key = _normalize_key(record_key)
        if canonical_key in seen_keys:
            skipped += 1
            skipped_duplicate_in_request += 1
            continue
        seen_keys.add(canonical_key)
        normalized["record_key"] = record_key
        normalized["updated_by"] = actor
        normalized["updated_at"] = datetime.utcnow().isoformat()
        prepared.append((record_key, normalized))

    existing_by_key = _find_records_by_keys(
        db,
        cid,
        "tds_accounted_without_expense_tag",
        [record_key for record_key, _ in prepared],
    )

    inserted = 0
    updated = 0
    skipped_locked = 0
    skipped_unchanged = 0
    for record_key, payload in prepared:
        existing = existing_by_key.get(record_key)
        if existing:
            if existing.locked:
                skipped += 1
                skipped_locked += 1
                continue
            existing_payload = _normalize_accounted_without_expense_tag_payload(dict(existing.payload or {}))
            if existing_payload == payload and str(existing.status or "").strip().lower() == "active":
                skipped += 1
                skipped_unchanged += 1
                continue
            existing.payload = payload
            existing.status = "active"
            existing.updated_at = datetime.utcnow()
            updated += 1
        else:
            db.add(
                TdsRecord(
                    company_id=cid,
                    record_type="tds_accounted_without_expense_tag",
                    record_key=record_key,
                    payload=payload,
                    status="active",
                )
            )
            inserted += 1

    _clear_accounted_caches(cid)
    _log_audit_event(
        db,
        cid,
        event_type="tds_accounted_without_expense_tag_save",
        actor=actor,
        module="tds_accounted",
        entity_type="tds_accounted_without_expense_tag",
        entity_key="tds-accounted-without-expense-tags",
        status="saved",
        details={
            "received": received,
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
            "skipped_missing_key": skipped_missing_key,
            "skipped_duplicate_in_request": skipped_duplicate_in_request,
            "skipped_locked": skipped_locked,
            "skipped_unchanged": skipped_unchanged,
        },
    )
    db.commit()
    return {
        "detail": "Without expenses tags saved",
        "received": received,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "skipped_missing_key": skipped_missing_key,
        "skipped_duplicate_in_request": skipped_duplicate_in_request,
        "skipped_locked": skipped_locked,
        "skipped_unchanged": skipped_unchanged,
    }


@router.get("/accounted/export")
def export_tds_accounted(
    company_id: int,
    view: Literal["deducted", "paid", "reconciliation"] = "deducted",
    format: Literal["xlsx", "csv"] = "xlsx",
    financial_year: str = "",
    tax_year: str = "",
    month: str = "all",
    branch: str = "",
    tds_ledger_name: str = "",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    cid = _company_scope(company_id)
    data = _build_tds_accounted_response(
        db,
        cid,
        financial_year=financial_year,
        tax_year=tax_year,
        month=month,
        branch=branch,
        tds_ledger_name=tds_ledger_name,
        table=view,
    )
    if view == "paid":
        rows = list(data.get("paid_rows") or [])
        headers: list[tuple[str, str]] = [
            ("Branch", "branch"),
            ("Accounting Date", "accounting_date"),
            ("Voucher Type", "voucher_type"),
            ("Voucher Number", "voucher_no"),
            ("Reference Type", "ref_type"),
            ("Reference Number", "ref_no"),
            ("Narration", "narration"),
            ("TDS Ledger Name", "tds_ledger_name"),
            ("Amount Paid", "amount_paid"),
            ("Bank/Cash Ledger Name", "bank_cash_ledger_name"),
            ("Remarks", "remarks"),
        ]
    elif view == "reconciliation":
        rows = list(data.get("reconciliation_rows") or [])
        headers = [
            ("Branch", "branch"),
            ("Financial Year", "financial_year"),
            ("Month", "month_label"),
            ("TDS Ledger Name", "tds_ledger_name"),
            ("Uploaded Opening Balance", "opening_balance"),
            ("Total TDS Deducted", "total_tds_deducted"),
            ("Total TDS Paid", "total_tds_paid"),
            ("Calculated Closing Balance", "calculated_closing_balance"),
            ("Uploaded Closing Balance", "uploaded_closing_balance"),
            ("Difference", "difference"),
            ("Reconciliation Status", "reconciliation_status"),
        ]
    else:
        rows = list(data.get("deducted_final_rows") or data.get("deducted_rows") or [])
        headers = [
            ("Branch", "branch"),
            ("Accounting Date", "accounting_date"),
            ("Voucher Type", "voucher_type"),
            ("Voucher Number", "voucher_no"),
            ("Reference Type", "ref_type"),
            ("Reference Number", "ref_no"),
            ("Narration", "narration"),
            ("Party Name", "party_name"),
            ("Nature of Transaction", "nature_of_transaction_ledger_name"),
            ("Expense Tag", "expense_tag"),
            ("Invoice No", "invoice_no"),
            ("Taxable Value", "taxable_value"),
            ("GST Total", "gst_total"),
            ("Invoice Value", "invoice_value"),
            ("TDS Deducted", "tds_deducted"),
            ("TDS Ledger Name", "tds_ledger_name"),
            ("Party Amount Calculated", "party_amount_calculated"),
            ("Party Amount Actual", "party_amount_actual"),
            ("Match Status", "match_status"),
            ("GST RCM", "gst_rcm"),
            ("Remarks", "remarks"),
        ]

    filename = f"tds_accounted_{view}.{format}"
    if format == "csv":
        stream = StringIO()
        csv = csv_writer(stream)
        csv.writerow([label for label, _ in headers])
        for row in rows:
            csv.writerow([row.get(key, "") for _, key in headers])
        payload = BytesIO(stream.getvalue().encode("utf-8"))
        payload.seek(0)
        return StreamingResponse(payload, media_type="text/csv", headers={"Content-Disposition": f"attachment; filename={filename}"})

    wb = Workbook()
    ws = wb.active
    ws.title = "TDS Accounted"
    ws.append([label for label, _ in headers])
    for row in rows:
        ws.append([row.get(key, "") for _, key in headers])
    out = BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(
        out,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.post("/ledger/classification/override")
def ledger_classification_override(
    company_id: int,
    req: LedgerClassificationOverrideRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    ledger = _find_record(db, cid, "ledger_entry", req.record_key)
    if not ledger:
        raise HTTPException(status_code=404, detail="Ledger entry not found")
    if ledger.locked:
        raise HTTPException(status_code=409, detail="Ledger entry is locked and cannot be modified")
    payload = ledger.payload or {}
    auto_class = _classify_ledger_entry(payload)
    current_audit = list(payload.get("classification_audit") or [])
    current_audit.append(
        {
            "event": "manual_classification_override",
            "actor": actor,
            "at": datetime.utcnow().isoformat(),
            "details": {
                "record_key": req.record_key,
                "previous_classification": str(payload.get("manual_classification") or auto_class),
                "new_classification": req.classification,
                "reason": req.reason.strip(),
            },
        }
    )
    ledger.payload = {
        **payload,
        "manual_classification": req.classification,
        "manual_classification_reason": req.reason.strip(),
        "manual_classification_by": actor,
        "manual_classification_at": datetime.utcnow().isoformat(),
        "classification_audit": current_audit,
    }
    _log_audit_event(
        db,
        cid,
        event_type="manual_override",
        actor=actor,
        module="ledger",
        entity_type="ledger_entry",
        entity_key=req.record_key,
        status="applied",
        details={"override_type": "ledger_classification", "reason": req.reason.strip()},
        before_values={"classification": str(payload.get("manual_classification") or auto_class)},
        after_values={"classification": req.classification},
    )
    db.commit()
    return {"detail": "Ledger classification override saved", "record_key": req.record_key, "classification": req.classification}


@router.get("/approval/records")
def approval_records(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
    transaction: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    vendor: str | None = None,
    status: str | None = None,
    override_only: bool = False,
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    return _approval_snapshot(
        db,
        cid,
        {
            "transaction": transaction or "",
            "pan": pan or "",
            "section": section or "",
            "vendor": vendor or "",
            "status": status or "all",
            "override_only": override_only,
        },
    )


@router.post("/approval/override")
def approval_override(
    company_id: int,
    req: ApprovalOverrideRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    tx = _find_record(db, cid, "transaction", req.transaction_key)
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found")
    if tx.locked:
        raise HTTPException(status_code=409, detail="Transaction is locked and cannot be modified")
    actor = _user_actor(user)
    payload = tx.payload or {}
    payload = {
        **payload,
        "selected_reportable_value": round(_safe_float(req.selected_reportable_value), 2),
        "override_reason": req.reason.strip(),
        "is_override": True,
        "approval_status": "pending",
    }
    tx.payload = _append_approval_audit(
        payload,
        "manual_override",
        actor,
        {
            "transaction_key": tx.record_key,
            "selected_reportable_value": round(_safe_float(req.selected_reportable_value), 2),
            "reason": req.reason.strip(),
        },
    )
    tx.approved = False
    _log_audit_event(
        db,
        cid,
        event_type="manual_override",
        actor=actor,
        module="approval",
        entity_type="transaction",
        entity_key=tx.record_key,
        status="applied",
        details={"override_type": "approval_value", "reason": req.reason.strip()},
        before_values={"selected_reportable_value": payload.get("selected_reportable_value")},
        after_values={"selected_reportable_value": round(_safe_float(req.selected_reportable_value), 2)},
    )
    db.commit()
    return {"detail": "Manual override saved", "transaction_key": tx.record_key}


@router.post("/approval/apply")
def approval_apply(
    company_id: int,
    req: ApprovalApplyRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    scoped = {_normalize_key(v) for v in req.values if str(v).strip()} if req.values else set()
    transactions = _list_records(db, cid, "transaction")
    approved_count = 0
    skipped_locked = 0

    for tx in transactions:
        payload = tx.payload or {}
        row = _approval_row(tx)
        target = ""
        if req.level == "transaction":
            target = tx.record_key
        elif req.level == "pan":
            target = row["pan"]
        elif req.level == "section":
            target = row["section"]
        if scoped and _normalize_key(target) not in scoped:
            continue
        if tx.locked:
            skipped_locked += 1
            continue

        selected = round(_safe_float(payload.get("selected_reportable_value"), _default_reportable_value(payload)), 2)
        next_payload = {
            **payload,
            "selected_reportable_value": selected,
            "approved_tds": selected,
            "approval_level": req.level,
            "approval_status": "approved",
            "approved_by": actor,
            "approved_at": datetime.utcnow().isoformat(),
        }
        tx.payload = _append_approval_audit(
            next_payload,
            "approved",
            actor,
            {"transaction_key": tx.record_key, "level": req.level, "lock_values": req.lock_values, "selected_reportable_value": selected},
        )
        tx.approved = True
        tx.locked = req.lock_values
        approved_count += 1

    db.commit()
    _log_audit_event(
        db,
        cid,
        event_type="approval_action",
        actor=actor,
        module="approval",
        entity_type="approval_batch",
        entity_key=req.level,
        status="completed",
        details={"level": req.level, "approved": approved_count, "skipped_locked": skipped_locked, "lock_values": req.lock_values},
    )
    db.commit()
    return {
        "detail": "Approval applied",
        "level": req.level,
        "approved": approved_count,
        "skipped_locked": skipped_locked,
        "lock_values": req.lock_values,
    }


@router.post("/approval/finalize")
def finalize_approval(company_id: int, req: ApprovalRequest, db: Session = Depends(get_db), user: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    transactions = _list_records(db, cid, "transaction")
    approved_count = 0
    skipped_locked = 0
    for tx in transactions:
        if tx.locked:
            skipped_locked += 1
            continue
        payload = tx.payload or {}
        books = _safe_float(payload.get("books_tds"))
        calc = _safe_float(payload.get("applicable_tds"), _safe_float(payload.get("calculated_tds")))
        chosen = books if req.mode == "books" else calc
        next_payload = {
            **payload,
            "selected_reportable_value": round(chosen, 2),
            "approved_tds": round(chosen, 2),
            "approval_mode": req.mode,
            "approval_level": "transaction",
            "approval_status": "approved",
            "approved_by": actor,
            "approved_at": datetime.utcnow().isoformat(),
            "is_override": bool(payload.get("is_override")),
        }
        tx.payload = _append_approval_audit(
            next_payload,
            "finalize_approval",
            actor,
            {"mode": req.mode, "lock_values": req.lock_values, "selected_reportable_value": round(chosen, 2)},
        )
        tx.approved = True
        tx.locked = req.lock_values
        approved_count += 1
    db.commit()
    _log_audit_event(
        db,
        cid,
        event_type="approval_action",
        actor=actor,
        module="approval",
        entity_type="approval_finalize",
        entity_key=req.mode,
        status="completed",
        details={"mode": req.mode, "approved": approved_count, "skipped_locked": skipped_locked, "lock_values": req.lock_values},
    )
    db.commit()
    return {
        "detail": "Approval applied",
        "mode": req.mode,
        "locked": req.lock_values,
        "approved": approved_count,
        "skipped_locked": skipped_locked,
        "records": len(transactions),
    }


@router.get("/adjustments/records")
def adjustments_records(
    company_id: int,
    quarter: str | None = None,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    status: str | None = None,
    adjustment_type: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _adjustment_rows(
        _adjustment_records(db, cid),
        {
            "quarter": quarter or "",
            "pan": pan or "",
            "vendor": vendor or "",
            "section": section or "",
            "status": status or "",
            "adjustment_type": adjustment_type or "",
        },
    )
    return {"count": len(rows), "rows": rows, "summary": _adjustment_summary(rows)}


@router.get("/adjustments/summary")
def adjustments_summary(
    company_id: int,
    quarter: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _adjustment_rows(_adjustment_records(db, cid), {"quarter": quarter or ""})
    return _adjustment_summary(rows)


@router.post("/adjustments/save")
def save_adjustments(
    company_id: int,
    req: AdjustmentsSaveRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    for idx, entry in enumerate(req.entries, start=1):
        quarter = _normalize_quarter(entry.quarter)
        record_key = f"ADJ-{quarter}-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}-{idx}"
        payload = {
            "quarter": quarter,
            "pan": _normalize_pan(entry.pan),
            "vendor": entry.vendor.strip(),
            "section": entry.section.strip().upper(),
            "adjustment_amount": round(_safe_float(entry.adjustment_amount), 2),
            "reason": entry.reason.strip(),
            "remarks": (entry.remarks or "").strip(),
            "status": "saved",
            "adjustment_type": entry.adjustment_type,
            "created_by": actor,
            "updated_by": actor,
        }
        payload = _append_adjustment_audit(payload, "created", actor, {"record_key": record_key, "quarter": quarter})
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type="adjustment_entry",
                record_key=record_key,
                payload=payload,
                amount=payload["adjustment_amount"],
                notes="Quarter-wise manual adjustment entry",
                status="active",
            ),
        )
    db.commit()
    rows = _adjustment_rows(_adjustment_records(db, cid))
    return {"detail": "Adjustments saved", "count": len(req.entries), "summary": _adjustment_summary(rows)}


@router.post("/adjustments/approve")
def approve_adjustments(
    company_id: int,
    req: AdjustmentActionRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    quarter = _normalize_quarter(req.quarter)
    quarter_rows = _adjustment_rows(_adjustment_records(db, cid), {"quarter": quarter})
    if not quarter_rows:
        raise HTTPException(status_code=404, detail="No adjustments found for selected quarter")
    quarter_total = round(sum(_safe_float(x["adjustment_amount"]) for x in quarter_rows), 2)
    if abs(quarter_total) > 0.001:
        raise HTTPException(status_code=422, detail=f"Validation failed: total adjustment for {quarter} must be zero before approval")
    for record in _adjustment_records(db, cid):
        p = record.payload or {}
        if _normalize_quarter(p.get("quarter")) != quarter:
            continue
        updated = {
            **p,
            "status": "approved",
            "updated_by": actor,
            "approved_by": actor,
            "approved_at": datetime.utcnow().isoformat(),
            "remarks": (req.remarks or p.get("remarks") or "").strip(),
        }
        record.payload = _append_adjustment_audit(updated, "approved", actor, {"quarter": quarter})
    db.commit()
    return {"detail": f"Adjustments approved for {quarter}", "quarter": quarter, "net_adjustment": quarter_total}


@router.post("/adjustments/finalize")
def finalize_adjustments(
    company_id: int,
    req: AdjustmentActionRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    quarter = _normalize_quarter(req.quarter)
    quarter_rows = _adjustment_rows(_adjustment_records(db, cid), {"quarter": quarter})
    if not quarter_rows:
        raise HTTPException(status_code=404, detail="No adjustments found for selected quarter")
    quarter_total = round(sum(_safe_float(x["adjustment_amount"]) for x in quarter_rows), 2)
    if abs(quarter_total) > 0.001:
        raise HTTPException(status_code=422, detail=f"Validation failed: total adjustment for {quarter} must be zero before finalization")
    for record in _adjustment_records(db, cid):
        p = record.payload or {}
        if _normalize_quarter(p.get("quarter")) != quarter:
            continue
        updated = {
            **p,
            "status": "finalized",
            "updated_by": actor,
            "finalized_by": actor,
            "finalized_at": datetime.utcnow().isoformat(),
            "remarks": (req.remarks or p.get("remarks") or "").strip(),
        }
        record.payload = _append_adjustment_audit(updated, "finalized", actor, {"quarter": quarter})
    db.commit()
    return {"detail": f"Adjustments finalized for {quarter}", "quarter": quarter, "net_adjustment": quarter_total}


def _extract_quarter(payload: dict[str, Any]) -> str:
    quarter = _normalize_quarter(payload.get("quarter"))
    if quarter:
        return quarter
    voucher_date = str(payload.get("voucher_date") or payload.get("date") or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", voucher_date):
        try:
            month = int(voucher_date[5:7])
            return f"Q{((month - 1) // 3) + 1}"
        except ValueError:
            return ""
    return ""


def _aggregate_group(rows: list[dict[str, Any]], key: str, label: str) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for row in rows:
        group_key = str(row.get(key) or "UNKNOWN")
        if group_key not in grouped:
            grouped[group_key] = {
                "group_key": group_key,
                "transactions": 0,
                "total_books_tds": 0.0,
                "total_approved_tds": 0.0,
                "total_traces_tds": 0.0,
                "total_variance": 0.0,
            }
        bucket = grouped[group_key]
        bucket["transactions"] += 1
        bucket["total_books_tds"] += _safe_float(row.get("books_tds"))
        bucket["total_approved_tds"] += _safe_float(row.get("approved_tds"))
        bucket["total_traces_tds"] += _safe_float(row.get("traces_tds"))
        bucket["total_variance"] += abs(_safe_float(row.get("variance_amount")))
    return sorted(
        [
            {
                label: item["group_key"],
                "transactions": item["transactions"],
                "total_books_tds": round(item["total_books_tds"], 2),
                "total_approved_tds": round(item["total_approved_tds"], 2),
                "total_traces_tds": round(item["total_traces_tds"], 2),
                "total_variance": round(item["total_variance"], 2),
            }
            for item in grouped.values()
        ],
        key=lambda x: (-_safe_float(x["total_approved_tds"]), str(x[label])),
    )


def _reports_dashboard_snapshot(db: Session, company_id: int, filters: dict[str, str]) -> dict[str, Any]:
    transactions = _list_records(db, company_id, "transaction")
    challans = _list_records(db, company_id, "challan")
    challan_utilization_map, _ = _challan_utilization(db, company_id)
    base_rows: list[dict[str, Any]] = []
    pans: set[str] = set()
    vendors: set[str] = set()
    sections: set[str] = set()
    quarters: set[str] = set()

    for tx in transactions:
        p = tx.payload or {}
        pan = _normalize_pan(p.get("vendor_pan") or p.get("pan")) or "UNKNOWN"
        vendor = str(p.get("vendor_name") or p.get("vendor_code") or p.get("vendor_key") or "Unknown")
        section = str(p.get("section") or "UNMAPPED")
        quarter = _extract_quarter(p)
        challan_no = str(p.get("challan_no") or "UNASSIGNED")
        books_tds = round(_safe_float(p.get("books_tds")), 2)
        approved_tds = round(_safe_float(p.get("approved_tds", p.get("calculated_tds"))), 2)
        traces_tds = round(_safe_float(p.get("traces_tds")), 2)
        variance = round(approved_tds - traces_tds, 2)
        status = "matched" if abs(variance) <= 1 else "unmatched"
        if abs(variance) > 1 and abs(books_tds - traces_tds) <= 1:
            status = "partially_matched"

        pans.add(pan)
        vendors.add(vendor)
        sections.add(section)
        if quarter:
            quarters.add(quarter)
        base_rows.append(
            {
                "transaction": tx.record_key,
                "pan": pan,
                "vendor": vendor,
                "section": section,
                "quarter": quarter or "UNSPECIFIED",
                "challan": challan_no,
                "books_tds": books_tds,
                "approved_tds": approved_tds,
                "traces_tds": traces_tds,
                "variance_amount": variance,
                "reconciliation_status": status,
            }
        )

    filtered_rows: list[dict[str, Any]] = []
    for row in base_rows:
        if filters.get("pan") and _normalize_key(filters["pan"]) not in _normalize_key(row["pan"]):
            continue
        if filters.get("vendor") and _normalize_key(filters["vendor"]) not in _normalize_key(row["vendor"]):
            continue
        if filters.get("section") and _normalize_key(filters["section"]) != _normalize_key(row["section"]):
            continue
        if filters.get("quarter") and _normalize_key(filters["quarter"]) != _normalize_key(row["quarter"]):
            continue
        filtered_rows.append(row)

    vendor_level = _aggregate_group(filtered_rows, "vendor", "vendor")
    pan_level = _aggregate_group(filtered_rows, "pan", "pan")
    section_level = _aggregate_group(filtered_rows, "section", "section")
    challan_level = _aggregate_group(filtered_rows, "challan", "challan")

    unutilized_rows: list[dict[str, Any]] = []
    for challan in challans:
        payload = challan.payload or {}
        paid = _safe_float(payload.get("amount_paid", payload.get("amount", challan.amount)))
        mapped = challan_utilization_map.get(challan.record_key, {"utilized": 0.0, "transactions": []})
        utilized = _safe_float(mapped.get("utilized"))
        remaining = round(max(0.0, paid - utilized), 2)
        if remaining <= 0:
            continue
        unutilized_rows.append(
            {
                "challan": challan.record_key,
                "amount_paid": round(paid, 2),
                "amount_utilized": round(utilized, 2),
                "remaining_amount": remaining,
                "utilization_pct": round((utilized / paid) * 100, 2) if paid > 0 else 0.0,
                "mapped_transactions": len(mapped.get("transactions") or []),
            }
        )
    unutilized_rows.sort(key=lambda x: (-_safe_float(x["remaining_amount"]), x["challan"]))

    matched = sum(1 for row in filtered_rows if row["reconciliation_status"] == "matched")
    unmatched = sum(1 for row in filtered_rows if row["reconciliation_status"] == "unmatched")
    partial = sum(1 for row in filtered_rows if row["reconciliation_status"] == "partially_matched")
    total_approved = round(sum(_safe_float(row["approved_tds"]) for row in filtered_rows), 2)
    total_books = round(sum(_safe_float(row["books_tds"]) for row in filtered_rows), 2)
    total_variance = round(sum(abs(_safe_float(row["variance_amount"])) for row in filtered_rows), 2)

    return {
        "kpis": {
            "total_transactions": len(filtered_rows),
            "total_approved_tds": total_approved,
            "total_books_tds": total_books,
            "total_variance": total_variance,
            "matched_transactions": matched,
            "partially_matched_transactions": partial,
            "unmatched_transactions": unmatched,
            "unutilized_challans": len(unutilized_rows),
            "unutilized_amount": round(sum(_safe_float(row["remaining_amount"]) for row in unutilized_rows), 2),
        },
        "reports": {
            "vendor_wise": vendor_level,
            "pan_wise": pan_level,
            "section_wise": section_level,
            "challan_wise": challan_level,
        },
        "dashboards": {
            "reconciliation_summary": {
                "status_buckets": [
                    {"status": "matched", "count": matched},
                    {"status": "partially_matched", "count": partial},
                    {"status": "unmatched", "count": unmatched},
                ],
                "summary_table": filtered_rows[:250],
            },
            "variance_summary": {
                "total_variance": total_variance,
                "avg_variance_per_transaction": round(total_variance / len(filtered_rows), 2) if filtered_rows else 0.0,
                "top_variance_transactions": sorted(filtered_rows, key=lambda x: abs(_safe_float(x["variance_amount"])), reverse=True)[:50],
            },
            "unutilized_challan": {
                "summary_table": unutilized_rows,
            },
        },
        "charts": {
            "vendor_top_10": vendor_level[:10],
            "pan_top_10": pan_level[:10],
            "section_top_10": section_level[:10],
            "challan_top_10": challan_level[:10],
            "status_distribution": [
                {"label": "Matched", "value": matched},
                {"label": "Partial", "value": partial},
                {"label": "Unmatched", "value": unmatched},
            ],
        },
        "details": filtered_rows,
        "filters": {
            "options": {
                "pan": sorted(pans),
                "vendor": sorted(vendors),
                "section": sorted(sections),
                "quarter": sorted(quarters),
            },
            "applied": filters,
        },
    }


@router.get("/reports/summary")
def report_summary(
    company_id: int,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    quarter: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    snapshot = _reports_dashboard_snapshot(
        db,
        cid,
        {
            "pan": pan or "",
            "vendor": vendor or "",
            "section": section or "",
            "quarter": _normalize_quarter(quarter),
        },
    )
    return {
        "detail": "Reports and dashboards snapshot",
        **snapshot,
        "vendor_wise": {row["vendor"]: row["total_approved_tds"] for row in snapshot["reports"]["vendor_wise"]},
        "pan_wise": {row["pan"]: row["total_approved_tds"] for row in snapshot["reports"]["pan_wise"]},
        "section_wise": {row["section"]: row["total_approved_tds"] for row in snapshot["reports"]["section_wise"]},
        "challan_unutilized": [
            {"challan": row["challan"], "remaining": row["remaining_amount"]}
            for row in snapshot["dashboards"]["unutilized_challan"]["summary_table"]
        ],
    }


@router.get("/reports/drilldown")
def reports_drilldown(
    company_id: int,
    report_type: str,
    value: str,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    quarter: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    report_type_key = _normalize_key(report_type)
    if report_type_key not in {"vendor", "pan", "section", "challan"}:
        raise HTTPException(status_code=400, detail="report_type must be one of: vendor, pan, section, challan")
    snapshot = _reports_dashboard_snapshot(
        db,
        cid,
        {
            "pan": pan or "",
            "vendor": vendor or "",
            "section": section or "",
            "quarter": _normalize_quarter(quarter),
        },
    )
    details = []
    for row in snapshot["details"]:
        if _normalize_key(row.get(report_type_key, "")) == _normalize_key(value):
            details.append(row)
    return {
        "detail": "Report drill-down data",
        "report_type": report_type_key,
        "value": value,
        "count": len(details),
        "kpis": {
            "total_approved_tds": round(sum(_safe_float(x["approved_tds"]) for x in details), 2),
            "total_books_tds": round(sum(_safe_float(x["books_tds"]) for x in details), 2),
            "total_variance": round(sum(abs(_safe_float(x["variance_amount"])) for x in details), 2),
        },
        "rows": details,
    }


def _log_audit_event(
    db: Session,
    company_id: int,
    event_type: str,
    actor: str,
    module: str,
    entity_type: str,
    entity_key: str,
    status: str,
    details: dict[str, Any],
    before_values: dict[str, Any] | None = None,
    after_values: dict[str, Any] | None = None,
) -> None:
    db.add(
        TdsAuditEvent(
            company_id=company_id,
            event_type=event_type,
            module=module,
            actor=actor,
            entity_type=entity_type,
            entity_key=entity_key,
            status=status,
            details=details or {},
            before_values=before_values or {},
            after_values=after_values or {},
        )
    )


def _log_mismatch_alert(
    db: Session,
    company_id: int,
    alert_type: str,
    source_module: str,
    severity: str,
    record_key: str,
    pan: str,
    vendor: str,
    section: str,
    message: str,
    metadata_json: dict[str, Any] | None = None,
) -> None:
    db.add(
        TdsMismatchAlert(
            company_id=company_id,
            alert_type=alert_type,
            source_module=source_module,
            severity=severity,
            record_key=record_key,
            pan=pan,
            vendor=vendor,
            section=section,
            message=message,
            metadata_json=metadata_json or {},
        )
    )


def _validate_challan_details(record: dict[str, Any]) -> tuple[bool, str]:
    challan_no = str(record.get("challan_no") or "").strip()
    cin = str(record.get("cin") or "").strip()
    bsr = str(record.get("bsr_code") or "").strip()
    if not challan_no and not cin:
        return False, "Missing challan number/CIN"
    if bsr and not bsr.isdigit():
        return False, "Invalid BSR code"
    if bsr and len(bsr) != 7:
        return False, "BSR code must be 7 digits"
    return True, ""


def _record_identity_key(record: dict[str, Any], fallback_index: int) -> str:
    return str(
        record.get("record_key")
        or record.get("transaction_key")
        or record.get("voucher_no")
        or f"row-{fallback_index}"
    ).strip()


def _build_validation_issues(module: str, stage: str, records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    duplicate_index: dict[str, int] = {}
    for idx, row in enumerate(records, start=1):
        record_key = _record_identity_key(row, idx)
        pan = _normalize_pan(row.get("pan") or row.get("vendor_pan"))
        vendor = str(row.get("vendor") or row.get("vendor_name") or "").strip()
        section = str(row.get("section") or "").strip().upper()
        amount = round(_safe_float(row.get("amount") or row.get("books_tds") or row.get("tds_amount")), 2)
        duplicate_key = "|".join([pan, vendor.lower(), section.lower(), str(amount), str(row.get("challan_no") or "")])

        if not pan:
            issues.append(
                {
                    "module": module,
                    "stage": stage,
                    "issue_type": "missing_pan",
                    "record_key": record_key,
                    "pan": "",
                    "vendor": vendor,
                    "section": section,
                    "status": "open",
                    "message": "PAN is missing",
                    "details": {"row_number": idx},
                }
            )
        elif not _is_valid_pan(pan):
            issues.append(
                {
                    "module": module,
                    "stage": stage,
                    "issue_type": "invalid_pan",
                    "record_key": record_key,
                    "pan": pan,
                    "vendor": vendor,
                    "section": section,
                    "status": "open",
                    "message": "PAN format is invalid",
                    "details": {"row_number": idx},
                }
            )
        if not section:
            issues.append(
                {
                    "module": module,
                    "stage": stage,
                    "issue_type": "missing_tds_section",
                    "record_key": record_key,
                    "pan": pan,
                    "vendor": vendor,
                    "section": "",
                    "status": "open",
                    "message": "TDS section tagging is missing",
                    "details": {"row_number": idx},
                }
            )
        challan_ok, challan_msg = _validate_challan_details(row)
        if not challan_ok:
            issues.append(
                {
                    "module": module,
                    "stage": stage,
                    "issue_type": "challan_mismatch",
                    "record_key": record_key,
                    "pan": pan,
                    "vendor": vendor,
                    "section": section,
                    "status": "open",
                    "message": challan_msg,
                    "details": {"row_number": idx, "challan_no": row.get("challan_no"), "cin": row.get("cin"), "bsr_code": row.get("bsr_code")},
                }
            )
        if duplicate_key in duplicate_index:
            issues.append(
                {
                    "module": module,
                    "stage": stage,
                    "issue_type": "duplicate_record",
                    "record_key": record_key,
                    "pan": pan,
                    "vendor": vendor,
                    "section": section,
                    "status": "open",
                    "message": "Duplicate record detected across upload/processing stages",
                    "details": {"row_number": idx, "matched_row_number": duplicate_index[duplicate_key]},
                }
            )
        else:
            duplicate_index[duplicate_key] = idx
    return issues


@router.post("/system-controls/validate")
def run_system_validation(
    company_id: int,
    req: ValidationRunRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    source_records = req.records or []
    if not source_records:
        source_records = [record.payload or {} for record in _list_records(db, cid, "transaction")]
    validation_run_id = f"VAL-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"
    issues = _build_validation_issues(req.module, req.stage, source_records)
    for issue in issues:
        db.add(TdsValidationIssue(company_id=cid, validation_run_id=validation_run_id, **issue))
        if issue["issue_type"] in {"challan_mismatch", "duplicate_record", "missing_pan", "missing_tds_section"}:
            _log_mismatch_alert(
                db,
                cid,
                alert_type=issue["issue_type"],
                source_module=req.module,
                severity="high" if issue["issue_type"] in {"challan_mismatch", "duplicate_record"} else "medium",
                record_key=issue["record_key"],
                pan=issue["pan"],
                vendor=issue["vendor"],
                section=issue["section"],
                message=issue["message"],
                metadata_json=issue["details"],
            )
    summary = {
        "total_records": len(source_records),
        "total_issues": len(issues),
        "missing_pan": len([x for x in issues if x["issue_type"] == "missing_pan"]),
        "missing_tds_section": len([x for x in issues if x["issue_type"] == "missing_tds_section"]),
        "duplicates": len([x for x in issues if x["issue_type"] == "duplicate_record"]),
        "challan_mismatch": len([x for x in issues if x["issue_type"] == "challan_mismatch"]),
    }
    _log_audit_event(
        db,
        cid,
        event_type="validation_run",
        actor=actor,
        module=req.module,
        entity_type="validation",
        entity_key=validation_run_id,
        status="completed",
        details={"stage": req.stage, **summary},
    )
    db.commit()
    return {"validation_run_id": validation_run_id, "summary": summary, "issues": issues[:500]}


@router.get("/system-controls/validation-errors")
def list_validation_errors(
    company_id: int,
    issue_type: str | None = None,
    module: str | None = None,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    safe_page = max(1, page)
    safe_page_size = min(500, max(1, page_size))
    query = db.query(TdsValidationIssue).filter(TdsValidationIssue.company_id == cid)
    if issue_type:
        query = query.filter(TdsValidationIssue.issue_type == issue_type)
    if module:
        query = query.filter(TdsValidationIssue.module == module)
    if pan:
        query = query.filter(TdsValidationIssue.pan.ilike(f"%{pan.strip().upper()}%"))
    if vendor:
        query = query.filter(TdsValidationIssue.vendor.ilike(f"%{vendor.strip()}%"))
    if section:
        query = query.filter(TdsValidationIssue.section.ilike(f"%{section.strip()}%"))
    if status:
        query = query.filter(TdsValidationIssue.status == status)
    total = query.count()
    rows = (
        query.order_by(TdsValidationIssue.created_at.desc(), TdsValidationIssue.id.desc())
        .offset((safe_page - 1) * safe_page_size)
        .limit(safe_page_size)
        .all()
    )
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "rows": [
            {
                "id": row.id,
                "validation_run_id": row.validation_run_id,
                "module": row.module,
                "stage": row.stage,
                "issue_type": row.issue_type,
                "record_key": row.record_key,
                "pan": row.pan,
                "vendor": row.vendor,
                "section": row.section,
                "status": row.status,
                "message": row.message,
                "details": row.details or {},
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ],
    }


@router.get("/system-controls/audit-logs")
def list_audit_logs(
    company_id: int,
    event_type: str | None = None,
    module: str | None = None,
    actor: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    safe_page = max(1, page)
    safe_page_size = min(500, max(1, page_size))
    query = db.query(TdsAuditEvent).filter(TdsAuditEvent.company_id == cid)
    if event_type:
        query = query.filter(TdsAuditEvent.event_type == event_type)
    if module:
        query = query.filter(TdsAuditEvent.module == module)
    if actor:
        query = query.filter(TdsAuditEvent.actor.ilike(f"%{actor.strip()}%"))
    if status:
        query = query.filter(TdsAuditEvent.status == status)
    total = query.count()
    rows = (
        query.order_by(TdsAuditEvent.created_at.desc(), TdsAuditEvent.id.desc())
        .offset((safe_page - 1) * safe_page_size)
        .limit(safe_page_size)
        .all()
    )
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "rows": [
            {
                "id": row.id,
                "event_type": row.event_type,
                "module": row.module,
                "actor": row.actor,
                "entity_type": row.entity_type,
                "entity_key": row.entity_key,
                "status": row.status,
                "details": row.details or {},
                "before_values": row.before_values or {},
                "after_values": row.after_values or {},
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ],
    }


@router.get("/system-controls/alerts")
def list_system_alerts(
    company_id: int,
    alert_type: str | None = None,
    severity: str | None = None,
    pan: str | None = None,
    vendor: str | None = None,
    section: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    safe_page = max(1, page)
    safe_page_size = min(500, max(1, page_size))
    query = db.query(TdsMismatchAlert).filter(TdsMismatchAlert.company_id == cid)
    if alert_type:
        query = query.filter(TdsMismatchAlert.alert_type == alert_type)
    if severity:
        query = query.filter(TdsMismatchAlert.severity == severity)
    if pan:
        query = query.filter(TdsMismatchAlert.pan.ilike(f"%{pan.strip().upper()}%"))
    if vendor:
        query = query.filter(TdsMismatchAlert.vendor.ilike(f"%{vendor.strip()}%"))
    if section:
        query = query.filter(TdsMismatchAlert.section.ilike(f"%{section.strip()}%"))
    if status:
        query = query.filter(TdsMismatchAlert.status == status)
    total = query.count()
    rows = (
        query.order_by(TdsMismatchAlert.created_at.desc(), TdsMismatchAlert.id.desc())
        .offset((safe_page - 1) * safe_page_size)
        .limit(safe_page_size)
        .all()
    )
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_page_size,
        "rows": [
            {
                "id": row.id,
                "alert_type": row.alert_type,
                "source_module": row.source_module,
                "severity": row.severity,
                "pan": row.pan,
                "vendor": row.vendor,
                "section": row.section,
                "record_key": row.record_key,
                "status": row.status,
                "message": row.message,
                "metadata": row.metadata_json or {},
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ],
    }


@router.get("/system-controls/exclusions/rules")
def list_exclusion_rules(
    company_id: int,
    status: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    query = db.query(TdsExclusionRule).filter(TdsExclusionRule.company_id == cid)
    if status:
        query = query.filter(TdsExclusionRule.status == status)
    rows = query.order_by(TdsExclusionRule.updated_at.desc(), TdsExclusionRule.id.desc()).all()
    overrides = db.query(TdsExclusionOverride).filter(TdsExclusionOverride.company_id == cid).order_by(TdsExclusionOverride.created_at.desc()).limit(200).all()
    return {
        "rules": [
            {
                "id": row.id,
                "rule_key": row.rule_key,
                "ledger_keyword": row.ledger_keyword,
                "default_excluded": bool(row.default_excluded),
                "allow_override": bool(row.allow_override),
                "status": row.status,
                "updated_by": row.updated_by,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
            for row in rows
        ],
        "overrides": [
            {
                "id": row.id,
                "record_key": row.record_key,
                "include_record": bool(row.include_record),
                "reason": row.reason,
                "actor": row.actor,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in overrides
        ],
    }


@router.post("/system-controls/exclusions/rules")
def save_exclusion_rule(
    company_id: int,
    req: ExclusionRuleRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    existing = (
        db.query(TdsExclusionRule)
        .filter(TdsExclusionRule.company_id == cid, TdsExclusionRule.rule_key == req.rule_key)
        .first()
    )
    before_values = {}
    if existing:
        before_values = {
            "ledger_keyword": existing.ledger_keyword,
            "default_excluded": existing.default_excluded,
            "allow_override": existing.allow_override,
            "status": existing.status,
        }
        existing.ledger_keyword = req.ledger_keyword
        existing.default_excluded = req.default_excluded
        existing.allow_override = req.allow_override
        existing.status = req.status
        existing.updated_by = actor
        row = existing
    else:
        row = TdsExclusionRule(
            company_id=cid,
            rule_key=req.rule_key,
            ledger_keyword=req.ledger_keyword,
            default_excluded=req.default_excluded,
            allow_override=req.allow_override,
            status=req.status,
            created_by=actor,
            updated_by=actor,
        )
        db.add(row)
    _log_audit_event(
        db,
        cid,
        event_type="exclusion_rule_change",
        actor=actor,
        module="system_controls",
        entity_type="exclusion_rule",
        entity_key=req.rule_key,
        status="saved",
        details={"ledger_keyword": req.ledger_keyword},
        before_values=before_values,
        after_values={"ledger_keyword": req.ledger_keyword, "default_excluded": req.default_excluded, "allow_override": req.allow_override, "status": req.status},
    )
    db.commit()
    return {"detail": "Exclusion rule saved", "rule_key": row.rule_key}


@router.post("/system-controls/exclusions/override")
def apply_exclusion_override(
    company_id: int,
    req: ExclusionOverrideRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    row = TdsExclusionOverride(
        company_id=cid,
        record_key=req.record_key,
        include_record=req.include_record,
        reason=req.reason,
        actor=actor,
    )
    db.add(row)
    _log_audit_event(
        db,
        cid,
        event_type="manual_override",
        actor=actor,
        module="system_controls",
        entity_type="exclusion_override",
        entity_key=req.record_key,
        status="applied",
        details={"include_record": req.include_record, "reason": req.reason},
    )
    db.commit()
    return {"detail": "Exclusion override applied", "record_key": req.record_key}


@router.post("/system-controls/processing/batch-compute")
def run_batch_compute(
    company_id: int,
    req: BatchComputeRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    batch_id = f"BATCH-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"
    transactions = _list_records(db, cid, "transaction")
    total = len(transactions)
    processed = 0
    failed = 0
    start = datetime.utcnow()
    for i in range(0, total, req.chunk_size):
        chunk = transactions[i : i + req.chunk_size]
        for tx in chunk:
            payload = tx.payload or {}
            books = _safe_float(payload.get("books_tds"))
            rate = _safe_float(payload.get("tds_rate"), 0.0)
            base = _safe_float(payload.get("base_amount"), _safe_float(payload.get("amount")))
            calculated = round(base * (rate / 100), 2) if rate > 0 else books
            tx.payload = {
                **payload,
                "calculated_tds": calculated,
                "applicable_tds": calculated,
                "batch_id": batch_id,
                "batch_processed_at": datetime.utcnow().isoformat(),
                "computation_status": "computed",
            }
            processed += 1
            if abs(books - calculated) > req.tolerance + req.round_off:
                failed += 1
    elapsed = int((datetime.utcnow() - start).total_seconds() * 1000)
    db.add(
        TdsProcessingBatch(
            company_id=cid,
            batch_id=batch_id,
            batch_type="tds_compute",
            status="completed",
            total_records=total,
            processed_records=processed,
            failed_records=failed,
            chunk_size=req.chunk_size,
            duration_ms=elapsed,
            metadata_json={"tolerance": req.tolerance, "round_off": req.round_off},
        )
    )
    _log_audit_event(
        db,
        cid,
        event_type="batch_compute",
        actor=actor,
        module="system_controls",
        entity_type="batch",
        entity_key=batch_id,
        status="completed",
        details={"total_records": total, "processed_records": processed, "failed_records": failed, "duration_ms": elapsed},
    )
    db.commit()
    return {"detail": "Batch compute completed", "batch_id": batch_id, "total_records": total, "processed_records": processed, "failed_records": failed, "duration_ms": elapsed}


@router.get("/system-controls/performance-status")
def get_performance_status(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    tx_rows = _list_records(db, cid, "transaction")
    by_pan: dict[str, dict[str, float]] = {}
    for tx in tx_rows:
        p = tx.payload or {}
        pan = _normalize_pan(p.get("vendor_pan") or p.get("pan")) or "UNKNOWN"
        if pan not in by_pan:
            by_pan[pan] = {"count": 0, "books_tds": 0.0, "applicable_tds": 0.0}
        by_pan[pan]["count"] += 1
        by_pan[pan]["books_tds"] += _safe_float(p.get("books_tds"))
        by_pan[pan]["applicable_tds"] += _safe_float(p.get("applicable_tds"), _safe_float(p.get("calculated_tds")))
    batch_rows = (
        db.query(TdsProcessingBatch)
        .filter(TdsProcessingBatch.company_id == cid)
        .order_by(TdsProcessingBatch.created_at.desc(), TdsProcessingBatch.id.desc())
        .limit(20)
        .all()
    )
    avg_duration = round(sum(row.duration_ms for row in batch_rows) / len(batch_rows), 2) if batch_rows else 0.0
    recent = [
        {
            "batch_id": row.batch_id,
            "status": row.status,
            "total_records": row.total_records,
            "processed_records": row.processed_records,
            "failed_records": row.failed_records,
            "chunk_size": row.chunk_size,
            "duration_ms": row.duration_ms,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in batch_rows
    ]
    throughput = round(sum(row.processed_records for row in batch_rows) / max(1, len(batch_rows)), 2) if batch_rows else 0.0
    return {
        "dataset": {"transactions": len(tx_rows), "unique_pans": len(by_pan)},
        "aggregation": {
            "pan_level": [
                {
                    "pan": pan,
                    "transactions": int(metrics["count"]),
                    "books_tds": round(metrics["books_tds"], 2),
                    "applicable_tds": round(metrics["applicable_tds"], 2),
                }
                for pan, metrics in sorted(by_pan.items(), key=lambda x: (-x[1]["count"], x[0]))[:500]
            ]
        },
        "processing": {
            "batches": recent,
            "avg_duration_ms": avg_duration,
            "avg_records_per_batch": throughput,
            "system_load_indicator": "high" if len(tx_rows) > 100000 else "medium" if len(tx_rows) > 25000 else "normal",
        },
    }
