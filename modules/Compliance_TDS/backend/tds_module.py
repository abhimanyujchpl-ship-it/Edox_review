from __future__ import annotations

from collections import defaultdict
from csv import DictReader, writer as csv_writer
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha1
from io import BytesIO, StringIO
import logging
import re
import zipfile
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import Boolean, DateTime, Integer, JSON, Numeric, String, Text, Index, UniqueConstraint
from sqlalchemy.orm import Mapped, Session, mapped_column
from openpyxl import Workbook, load_workbook

from app.core.database import Base, get_db
from app.core.security import LocalAuthUser, get_current_user

router = APIRouter(prefix="/api/compliance/tds", tags=["Compliance - TDS"])
logger = logging.getLogger(__name__)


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


class BulkUploadRequest(BaseModel):
    upload_type: Literal["books", "tds_payable", "traces_conso", "challan"]
    rows: list[dict[str, Any]] = Field(default_factory=list)


class ComputeRequest(BaseModel):
    tolerance: float = 1.0
    round_off: float = 0.0
    transaction_keys: list[str] = Field(default_factory=list)


class VarianceToleranceRequest(BaseModel):
    amount_tolerance: float = Field(default=1.0, ge=0)
    percentage_tolerance: float = Field(default=1.0, ge=0)
    round_off_limit: float = Field(default=1.0, ge=0)


class VarianceRoundOffApplyRequest(BaseModel):
    comparison_type: Literal["books_vs_traces", "traces_vs_applicable", "books_vs_applicable"] = "books_vs_traces"
    amount_tolerance: float | None = Field(default=None, ge=0)
    percentage_tolerance: float | None = Field(default=None, ge=0)
    round_off_limit: float | None = Field(default=None, ge=0)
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


class ChallanMergeRequest(BaseModel):
    primary_challan: str = Field(min_length=1, max_length=128)
    duplicate_challan: str = Field(min_length=1, max_length=128)


class ChallanMapRequest(BaseModel):
    challan_no: str = Field(min_length=1, max_length=128)
    transaction_keys: list[str] = Field(default_factory=list)
    override: bool = False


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
    pan_validity_status: str = Field(default="pending", min_length=1, max_length=32)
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

PAN_REGEX = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
FINANCIAL_YEAR_REGEX = re.compile(r"^\d{4}-\d{2}$")
LOWER_NO_DEDUCTION_TEMPLATE_HEADERS = ["Deductee Name", "PAN", "Financial Year", "Certificate Number"]
LOWER_NO_DEDUCTION_WRITE_ROLES = {"super_admin", "admin", "accountant", "finance", "manager", "operator"}
MASTER_TYPES: dict[str, str] = {
    "deductor": "deductor_master",
    "vendor": "vendor_master",
    "deductee": "deductee_master",
    "applicability": "applicability_master",
    "lower_deduction": "lower_deduction_master",
    "exclusion": "exclusion_master",
    "no_deduction": "no_deduction_master",
    "person": "person_master",
    "keyword": "keyword_master",
}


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


def _list_records(db: Session, company_id: int, record_type: str) -> list[TdsRecord]:
    return (
        db.query(TdsRecord)
        .filter(TdsRecord.company_id == company_id, TdsRecord.record_type == record_type)
        .order_by(TdsRecord.updated_at.desc(), TdsRecord.id.desc())
        .all()
    )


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


def _upsert_record(db: Session, company_id: int, data: TdsUpsert) -> TdsRecord:
    existing = _find_record(db, company_id, data.record_type, data.record_key)
    if existing:
        if existing.locked:
            raise HTTPException(status_code=409, detail="Record is locked and cannot be modified")
        existing.payload = data.payload
        existing.amount = data.amount
        existing.notes = data.notes
        existing.status = data.status
        existing.updated_at = datetime.utcnow()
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
    return row


def _safe_float(value: Any, fallback: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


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


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _normalize_pan(value: Any) -> str:
    return str(value or "").strip().upper()


def _is_valid_pan(value: str) -> bool:
    return bool(PAN_REGEX.match(value))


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
        payload = row.payload or {}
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
        tan = str(normalized.get("tan") or "").strip().upper()
        name = str(normalized.get("name") or "").strip()
        deductor_type = str(normalized.get("deductor_type") or normalized.get("deductorType") or "").strip()
        if not tan:
            raise HTTPException(status_code=400, detail="TAN is required")
        if not name:
            raise HTTPException(status_code=400, detail="Deductor name is required")
        if not deductor_type:
            raise HTTPException(status_code=400, detail="Deductor type is required")
        normalized.update(
            {
                "tan": tan,
                "name": name,
                "deductor_type": deductor_type,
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
            keyword_list = [x.strip() for x in str(keyword_source).split(",") if x.strip()]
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
            applicability_rows = _list_records(db, company_id, "applicability_master")
            allowed_natures: set[str] = set()
            for app_row in applicability_rows:
                if str(app_row.status or "").strip().lower() == "deleted":
                    continue
                app_payload = app_row.payload or {}
                app_fy = str(app_payload.get("financial_year") or app_payload.get("financialYear") or "").strip()
                if app_fy != financial_year:
                    continue
                app_nature = str(
                    app_payload.get("nature_of_transaction")
                    or app_payload.get("natureOfTransaction")
                    or app_payload.get("transaction_nature")
                    or ""
                ).strip()
                if app_nature:
                    allowed_natures.add(app_nature.casefold())
            if allowed_natures and nature.casefold() not in allowed_natures:
                raise HTTPException(
                    status_code=400,
                    detail=f'Nature of Transaction "{nature}" is not available in Applicability Rules for {financial_year}',
                )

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

    elif area == "vendor":
        name = str(normalized.get("vendor_name") or normalized.get("name") or "").strip()
        pan = _normalize_pan(normalized.get("pan"))
        is_import = bool(normalized.get("is_import_vendor", False))
        manual_rate = _safe_float(normalized.get("manual_tds_rate"), _safe_float(normalized.get("manual_rate")))
        pan_status = str(normalized.get("pan_status") or ("validated" if normalized.get("pan_validated") else "pending")).strip().lower()
        if not name:
            raise HTTPException(status_code=400, detail="Vendor name is required")
        if not pan:
            raise HTTPException(status_code=400, detail="PAN is required")
        if not _is_valid_pan(pan):
            raise HTTPException(status_code=400, detail="Invalid PAN format")
        if pan_status not in {"validated", "invalid", "pending"}:
            raise HTTPException(status_code=400, detail="PAN status must be validated, invalid, or pending")
        if is_import and manual_rate > 0:
            _validate_rate(manual_rate, "Manual TDS rate")
        existing_pan = (
            db.query(TdsRecord)
            .filter(TdsRecord.company_id == company_id, TdsRecord.record_type == "vendor_master")
            .all()
        )
        for row in existing_pan:
            if existing and row.id == existing.id:
                continue
            row_pan = _normalize_pan((row.payload or {}).get("pan"))
            if row_pan and row_pan == pan:
                raise HTTPException(status_code=409, detail="PAN already mapped to another vendor")
        normalized.update(
            {
                "vendor_name": name,
                "pan": pan,
                "pan_status": pan_status,
                "pan_validated": pan_status == "validated",
                "is_import_vendor": is_import,
                "manual_tds_rate": manual_rate if is_import else 0.0,
            }
        )

    elif area == "deductee":
        deductee_id = str(normalized.get("deductee_id") or "").strip()
        deductee_name = str(normalized.get("deductee_name") or normalized.get("name") or "").strip()
        pan = _normalize_pan(normalized.get("pan"))
        residential_status = str(normalized.get("residential_status") or "Resident").strip()
        person_status = str(normalized.get("person_status") or "").strip()
        pan_status = str(normalized.get("pan_status") or normalized.get("pan_validity_status") or "pending").strip().lower()
        pan_validation_date_raw = normalized.get("pan_validation_date") or normalized.get("last_pan_validation_date") or ""
        pan_validation_date = str(pan_validation_date_raw).strip()
        vendor_key = str(normalized.get("vendor_key") or normalized.get("vendor_code") or "").strip()

        if not deductee_name:
            raise HTTPException(status_code=400, detail="Deductee name is required")
        if not pan or not _is_valid_pan(pan):
            raise HTTPException(status_code=400, detail="Valid PAN is required")
        if pan_status not in {"validated", "invalid", "pending"}:
            raise HTTPException(status_code=400, detail="PAN status must be validated, invalid, or pending")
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
    pan = _normalize_pan(payload.get("pan"))
    if pan and _is_valid_pan(pan):
        return f"DED-{pan}"
    return str(fallback or "").strip()


def _normalize_deductee_payload(payload: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(payload or {})
    pan = _normalize_pan(normalized.get("pan"))
    name = str(normalized.get("name") or normalized.get("deductee_name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required")
    if not pan or not _is_valid_pan(pan):
        raise HTTPException(status_code=400, detail="Valid PAN is required")
    pan_status = str(normalized.get("pan_validity_status") or normalized.get("pan_status") or "pending").strip().lower()
    if pan_status not in {"validated", "invalid", "pending"}:
        raise HTTPException(status_code=400, detail="PAN validity status must be validated, invalid, or pending")
    last_pan_validation_date = str(normalized.get("last_pan_validation_date") or normalized.get("pan_validation_date") or "").strip()
    if last_pan_validation_date:
        _parse_date(last_pan_validation_date, "Last PAN validation date")
    residential_status = str(normalized.get("residential_status") or "Resident").strip()
    person_status = str(normalized.get("person_status") or "Individual").strip()
    deductee_id = f"DED-{pan}"
    return {
        "deductee_id": deductee_id,
        "deductee_name": name,
        "name": name,
        "pan": pan,
        "residential_status": residential_status,
        "person_status": person_status,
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
        "pan_validity_status": str(payload.get("pan_validity_status") or payload.get("pan_status") or ""),
        "last_pan_validation_date": str(payload.get("last_pan_validation_date") or payload.get("pan_validation_date") or ""),
        "status": row.status,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        "created_by": str(payload.get("created_by") or "system"),
        "updated_by": str(payload.get("updated_by") or "system"),
    }


def _parse_file_rows(file_name: str, raw: bytes) -> list[dict[str, Any]]:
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
        return [dict(row) for row in reader]
    if lower_name.endswith(".xlsx") or lower_name.endswith(".xlsm") or lower_name.endswith(".xls"):
        wb = load_workbook(filename=BytesIO(raw), read_only=True, data_only=True)
        ws = wb.active
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return []
        headers = [str(h or "").strip() for h in rows[0]]
        out: list[dict[str, Any]] = []
        for r in rows[1:]:
            item: dict[str, Any] = {}
            for idx, header in enumerate(headers):
                if not header:
                    continue
                item[header] = _json_safe(r[idx] if idx < len(r) else None)
            out.append(item)
        return out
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
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d%m%Y", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            continue
    return None


def _fy_from_date(value: Any) -> str:
    d = _parse_flexible_date(value)
    if not d:
        return ""
    start = d.year if d.month >= 4 else d.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def _normalize_ymd_date(value: Any) -> str:
    d = _parse_flexible_date(value)
    if d:
        return d.strftime("%Y-%m-%d")
    return str(value or "").strip()


def _parse_ledger_date(raw: Any) -> datetime | None:
    value = str(raw or "").strip()
    if not value:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            continue
    return None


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


def _compute_transactions(
    db: Session,
    company_id: int,
    tolerance: float,
    round_off: float,
    transaction_keys: set[str] | None = None,
) -> dict[str, Any]:
    transactions = _list_records(db, company_id, "transaction")
    if transaction_keys:
        transactions = [x for x in transactions if x.record_key in transaction_keys]
    rules = {x.record_key: x for x in _list_records(db, company_id, "applicability_master")}
    vendors = {x.record_key: x for x in _list_records(db, company_id, "vendor_master")}
    deductees = _list_records(db, company_id, "deductee_master")
    special_cases = {x.record_key: x for x in _list_records(db, company_id, "special_case")}
    lower_master = _list_records(db, company_id, "lower_deduction_master")
    exclusions = _list_records(db, company_id, "exclusion_master")
    no_deductions = _list_records(db, company_id, "no_deduction_master")

    deductee_by_vendor: dict[str, dict[str, Any]] = {}
    for row in deductees:
        p = row.payload or {}
        vendor_key = str(p.get("vendor_key") or "").strip()
        if vendor_key:
            deductee_by_vendor[vendor_key] = p

    excluded_vendors = {str((x.payload or {}).get("vendor_key") or "").strip() for x in exclusions}
    no_deduction_vendors = {str((x.payload or {}).get("vendor_key") or "").strip() for x in no_deductions}

    lower_by_vendor_fy: dict[tuple[str, str], TdsRecord] = {}
    for cert in lower_master:
        p = cert.payload or {}
        vendor_key = str(p.get("vendor_key") or "").strip()
        fy = str(p.get("financial_year") or "").strip()
        if vendor_key and fy:
            lower_by_vendor_fy[(vendor_key, fy)] = cert

    rows: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []
    summary = {
        "total_transactions": 0,
        "taxable_amount": 0.0,
        "computed_tds": 0.0,
        "exceptions": 0,
        "skipped_records": 0,
        "books_total": 0.0,
        "variance_total": 0.0,
    }

    pan_running_totals: dict[str, float] = defaultdict(float)
    for tx in transactions:
        summary["total_transactions"] += 1
        payload = tx.payload or {}
        tx_errors: list[str] = []
        section = str(payload.get("section") or payload.get("mapped_section") or payload.get("manual_section") or "").strip()
        expense_category = str(payload.get("expense_category") or "misc").strip().lower()

        if not section:
            for code, rule in rules.items():
                categories = (rule.payload or {}).get("expense_categories", [])
                if expense_category and expense_category in [str(c).strip().lower() for c in categories]:
                    section = code
                    break

        vendor_key = str(payload.get("vendor_code") or payload.get("vendor_key") or payload.get("vendor_pan") or "").strip()
        amount = _safe_float(payload.get("amount"))
        books_tds = _safe_float(payload.get("books_tds"))

        if amount <= 0:
            tx_errors.append("Transaction amount must be greater than zero")
        if not section:
            tx_errors.append("TDS section could not be identified")
        if not vendor_key:
            tx_errors.append("Vendor mapping is missing")

        rule = rules.get(section) if section else None
        vendor = vendors.get(vendor_key) if vendor_key else None
        deductee_payload = deductee_by_vendor.get(vendor_key, {})

        if section and not rule:
            tx_errors.append("Applicability rule not found for section")
        if vendor_key and not vendor:
            tx_errors.append("Vendor master record not found")

        rule_payload = rule.payload if rule else {}
        vendor_payload = vendor.payload if vendor else {}

        pan = _normalize_pan(vendor_payload.get("pan") or deductee_payload.get("pan_as_per_traces") or payload.get("vendor_pan"))
        has_pan = bool(pan and _is_valid_pan(pan))
        pan_status = str(vendor_payload.get("pan_status") or deductee_payload.get("pan_status") or ("validated" if has_pan else "missing")).strip().lower()
        is_import = bool(vendor_payload.get("is_import_vendor", False))
        manual_rate = _safe_float(vendor_payload.get("manual_tds_rate"), _safe_float(vendor_payload.get("manual_rate")))
        vendor_exempt = bool(vendor_payload.get("exempt_vendor", False)) or vendor_key in excluded_vendors
        vendor_no_deduction = bool(vendor_payload.get("no_deduction_case", False)) or vendor_key in no_deduction_vendors

        base_rate = _safe_float(rule_payload.get("default_rate"), _safe_float(rule_payload.get("rate")))
        higher_rate = _safe_float(rule_payload.get("higher_rate"), max(base_rate, 20.0))
        missing_pan_rate = _safe_float(rule_payload.get("missing_pan_rate"), higher_rate)
        threshold = _safe_float(rule_payload.get("transaction_threshold"), _safe_float(rule_payload.get("threshold")))
        pan_threshold = _safe_float(rule_payload.get("pan_threshold"))
        computation_type = str(rule_payload.get("computation_type") or "from_zero").strip().lower()

        tx_date = str(payload.get("voucher_date") or payload.get("date") or "")
        fy = str(payload.get("financial_year") or "")
        if not fy and tx_date:
            try:
                d = datetime.strptime(tx_date[:10], "%Y-%m-%d")
                fy_start = d.year if d.month >= 4 else d.year - 1
                fy = f"{fy_start}-{str(fy_start + 1)[-2:]}"
            except ValueError:
                fy = ""
        cert = lower_by_vendor_fy.get((vendor_key, fy)) if fy else None

        special_flags: list[str] = []
        applied_rate = base_rate
        reason = "base_rule"
        final_status = "computed"

        section_special = special_cases.get(f"section:{section}")
        vendor_special = special_cases.get(f"vendor:{vendor_key}")
        if section_special and _safe_float((section_special.payload or {}).get("override_rate"), -1) >= 0:
            applied_rate = _safe_float((section_special.payload or {}).get("override_rate"))
            reason = "section_special_rate"
        if vendor_special and _safe_float((vendor_special.payload or {}).get("override_rate"), -1) >= 0:
            applied_rate = _safe_float((vendor_special.payload or {}).get("override_rate"))
            reason = "vendor_special_rate"
        if is_import and manual_rate > 0:
            applied_rate = manual_rate
            reason = "import_manual_rate"
            special_flags.append("import_vendor")
        elif cert:
            cert_payload = cert.payload or {}
            cert_limit = _safe_float(cert_payload.get("limit_amount"))
            cert_utilized = _safe_float(cert_payload.get("utilized_amount"))
            cert_remaining = round(cert_limit - cert_utilized, 2)
            cert_rate = _safe_float(cert_payload.get("override_rate"))
            cert_type = str(cert_payload.get("certificate_type") or "lower")
            if cert_remaining > 0:
                applied_rate = 0.0 if cert_type == "nil" else cert_rate
                reason = "lower_deduction_certificate"
                special_flags.append("nil_deduction" if cert_type == "nil" else "lower_deduction")
                cert_payload["utilized_amount"] = round(cert_utilized + amount, 2)
                cert.payload = cert_payload
            else:
                reason = "certificate_limit_exhausted_normal_rate"
        elif vendor_no_deduction:
            applied_rate = 0.0
            reason = "no_deduction"
            special_flags.append("no_deduction")
        elif vendor_exempt:
            applied_rate = 0.0
            reason = "exclusion"
            special_flags.append("exclusion")
        elif not has_pan:
            applied_rate = missing_pan_rate
            reason = "missing_pan_higher_rate"
            special_flags.append("missing_pan")

        pan_key = pan
        projected_pan_total = pan_running_totals[pan_key] + amount
        if computation_type == "after_threshold":
            tx_taxable = max(0.0, amount - threshold)
            pan_taxable = max(0.0, projected_pan_total - pan_threshold) if pan_threshold > 0 else amount
        else:
            tx_taxable = amount if amount >= threshold else 0.0
            pan_taxable = amount if (pan_threshold <= 0 or projected_pan_total >= pan_threshold) else 0.0
        taxable = min(tx_taxable, pan_taxable) if pan_threshold > 0 else tx_taxable
        transaction_threshold_passed = amount >= threshold
        pan_threshold_passed = pan_threshold <= 0 or projected_pan_total >= pan_threshold
        threshold_status = "passed" if (transaction_threshold_passed and pan_threshold_passed) else "not_passed"

        if tx_errors:
            final_status = "error"
            taxable = 0.0
            applied_rate = 0.0
            reason = "validation_error"
            summary["exceptions"] += 1
            summary["skipped_records"] += 1
        elif taxable <= 0:
            final_status = "skipped"
            summary["skipped_records"] += 1

        calculated = round((taxable * applied_rate / 100.0) + round_off, 2) if final_status != "error" else 0.0
        if pan_key:
            pan_running_totals[pan_key] = projected_pan_total
        traces_tds = _safe_float(payload.get("traces_tds"))
        variance_books_vs_calc = round(books_tds - calculated, 2)
        variance_books_vs_traces = round(books_tds - traces_tds, 2)
        variance_traces_vs_calc = round(traces_tds - calculated, 2)
        variance_flag = (
            abs(variance_books_vs_calc) > tolerance
            or abs(variance_books_vs_traces) > tolerance
            or abs(variance_traces_vs_calc) > tolerance
        )

        audit = {
            "section_identification": section,
            "vendor_mapping": vendor_key,
            "pan_used": pan,
            "pan_status": pan_status,
            "computation_type": computation_type,
            "transaction_threshold": threshold,
            "pan_threshold": pan_threshold,
            "transaction_threshold_passed": transaction_threshold_passed,
            "pan_threshold_passed": pan_threshold_passed,
            "rate_rule": reason,
            "special_flags": special_flags,
            "validation_errors": tx_errors,
            "computed_at": datetime.utcnow().isoformat(),
        }

        tx.payload = {
            **payload,
            "section": section or "UNMAPPED",
            "vendor_key": vendor_key,
            "vendor_pan": pan,
            "pan_status": pan_status,
            "threshold_status": threshold_status,
            "applied_rate": applied_rate,
            "computed_reason": reason,
            "computed_amount": taxable,
            "calculated_tds": calculated,
            "final_status": final_status,
            "special_flags": special_flags,
            "variance_books_vs_calc": variance_books_vs_calc,
            "variance_books_vs_traces": variance_books_vs_traces,
            "variance_traces_vs_calc": variance_traces_vs_calc,
            "variance_flag": variance_flag,
            "tolerance": tolerance,
            "round_off": round_off,
            "computation_audit": audit,
        }

        if tx_errors:
            exceptions.append({"transaction": tx.record_key, "errors": tx_errors})

        summary["books_total"] += books_tds
        summary["taxable_amount"] += taxable
        summary["computed_tds"] += calculated
        summary["variance_total"] += variance_books_vs_calc

        rows.append(
            {
                "transaction": tx.record_key,
                "vendor": vendor_key,
                "pan": pan,
                "section": section or "UNMAPPED",
                "threshold_status": threshold_status,
                "applied_rate": round(applied_rate, 4),
                "computed_amount": round(taxable, 2),
                "calculated_tds": calculated,
                "final_status": final_status,
                "special_flags": special_flags,
                "variance_flag": variance_flag,
                "errors": tx_errors,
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
    applicability = _list_records(db, company_id, "applicability_master")
    category_to_section: dict[str, str] = {}
    for rule in applicability:
        for cat in (rule.payload or {}).get("expense_categories", []):
            category_to_section[_normalize_key(cat)] = rule.record_key

    existing_keys = {r.record_key for r in _list_records(db, company_id, "transaction")}
    seen: set[str] = set()
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    duplicates: list[int] = []

    for index, row in enumerate(rows, start=2):
        payload = {str(k).strip(): v for k, v in row.items()}
        def pick(*keys: str) -> Any:
            for key in keys:
                if key in payload and payload.get(key) not in (None, ""):
                    return payload.get(key)
            return None

        voucher_no = str(pick("voucher_no", "vch no", "Invoice no", "invoice no", "id") or "").strip()
        vendor_code = str(pick("vendor_code", "Party PAN", "party pan", "vendor_pan") or "").strip()
        expense_category = str(pick("expense_category", "Expense A/cs Classification", "expense a/cs classification") or "").strip()
        section = str(pick("section", "tds_section", "Party - Head Classification", "party - head classification") or "").strip()
        amount = _safe_float(pick("amount", "taxable value", "Taxable Value"))
        books_tds = _safe_float(pick("books_tds", "TDS Payable amount", "TDS Receivable amount", "tds_amount"))
        mapped_section = category_to_section.get(_normalize_key(expense_category), "")
        final_section = section or mapped_section
        record_key = voucher_no or f"TXN-{index}"
        dup_hash = _row_hash([voucher_no, vendor_code, amount, books_tds, expense_category])

        row_errors: list[tuple[str, str]] = []
        if not final_section:
            row_errors.append(("MISSING_SECTION", "Mandatory TDS section is missing"))
        if amount <= 0:
            row_errors.append(("INVALID_AMOUNT", "Amount should be greater than zero"))
        if dup_hash in seen or record_key in existing_keys:
            row_errors.append(("DUPLICATE", "Duplicate transaction detected"))
            duplicates.append(index)
        seen.add(dup_hash)

        normalized = {
            **payload,
            "accounting_date": _normalize_ymd_date(pick("accounting_date", "Accounting date")),
            "vch_typ": str(pick("vch_typ", "Vch typ") or ""),
            "record_key": record_key,
            "voucher_no": voucher_no or record_key,
            "invoice_date": _normalize_ymd_date(pick("invoice_date", "Invoice date")),
            "invoice_no": str(pick("invoice_no", "Invoice no") or ""),
            "party_name": str(pick("party_name", "Party name") or ""),
            "party_pan": str(pick("party_pan", "Party PAN", "vendor_pan") or ""),
            "party_tan": str(pick("party_tan", "Party TAN") or ""),
            "party_acs_classification": str(pick("party_acs_classification", "Party A/cs Classification") or ""),
            "party_head_classification": str(pick("party_head_classification", "Party - Head Classification") or ""),
            "books_ledger_name": str(pick("books_ledger_name", "Books Ledger Name") or ""),
            "expense_acs_classification": str(pick("expense_acs_classification", "Expense A/cs Classification") or ""),
            "expense_head_classification": str(pick("expense_head_classification", "Expense - Head Classification") or ""),
            "taxable_value": amount,
            "gst_amount": _safe_float(pick("gst_amount", "gst amount")),
            "other": _safe_float(pick("other", "Other")),
            "total_invoice_amount": _safe_float(pick("total_invoice_amount", "Total invoice amount")),
            "tds_payable_amount": _safe_float(pick("tds_payable_amount", "TDS Payable amount")),
            "tds_receivable_amount": _safe_float(pick("tds_receivable_amount", "TDS Receivable amount")),
            "narration": str(pick("narration", "Narration") or ""),
            "vendor_code": vendor_code,
            "expense_category": expense_category,
            "section": final_section,
            "mapped_section": mapped_section,
            "amount": amount,
            "books_tds": books_tds,
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)

        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})

    return {"preview_rows": preview, "errors": errors, "duplicates": duplicates}


def _validate_ledger(db: Session, company_id: int, rows: list[dict[str, Any]]) -> dict[str, Any]:
    existing_keys = {r.record_key for r in _list_records(db, company_id, "ledger_entry")}
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    ignored: list[dict[str, Any]] = []
    seen: set[str] = set()
    traces_keys = {r.record_key for r in _list_records(db, company_id, "traces")}

    for index, row in enumerate(rows, start=2):
        payload = {str(k).strip(): v for k, v in row.items()}
        reference = str(payload.get("reference") or payload.get("voucher_no") or payload.get("id") or "").strip()
        amount = _safe_float(payload.get("amount"))
        manual_class = str(payload.get("manual_classification") or "").strip().lower()
        ignore = str(payload.get("ignore") or "").strip().lower() in {"yes", "true", "1"}
        auto_class = _classify_ledger_entry(payload)
        final_class = manual_class or auto_class
        record_key = reference or f"LEDGER-{index}"
        dup_hash = _row_hash([record_key, amount, final_class])

        if ignore:
            ignored_row = {**payload, "record_key": record_key, "status": "ignored"}
            ignored.append(ignored_row)
            preview.append(ignored_row)
            continue

        row_errors: list[tuple[str, str]] = []
        if amount == 0:
            row_errors.append(("INVALID_AMOUNT", "Ledger amount cannot be zero"))
        if dup_hash in seen or record_key in existing_keys:
            row_errors.append(("DUPLICATE", "Duplicate ledger entry detected"))
        seen.add(dup_hash)
        auto_tagged = reference in traces_keys

        normalized = {
            **payload,
            "record_key": record_key,
            "amount": amount,
            "entry_type": final_class,
            "auto_classification": auto_class,
            "manual_override": bool(manual_class),
            "auto_tagged": auto_tagged,
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)
        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})

    return {"preview_rows": preview, "errors": errors, "ignored_rows": ignored}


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
    for item in flattened:
        db.add(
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
    ingestion_type: Literal["transactions", "ledger", "traces"],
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
            "TDS Payable amount",
            "TDS Receivable amount",
            "narration",
        ]
    elif ingestion_type == "ledger":
        headers = ["reference", "date", "amount", "narration", "voucher_type", "manual_classification", "ignore"]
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


@router.post("/ingestion/{ingestion_type}/validate")
async def validate_ingestion_file(
    ingestion_type: Literal["transactions", "ledger", "traces"],
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    raw = await file.read()
    upload_id = f"{ingestion_type}-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"

    if ingestion_type == "transactions":
        rows = _parse_file_rows(file.filename or "upload.csv", raw)
        result = _validate_transactions(db, cid, rows)
    elif ingestion_type == "ledger":
        rows = _parse_file_rows(file.filename or "upload.csv", raw)
        result = _validate_ledger(db, cid, rows)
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
    rows, _structured = _parse_traces_payload(file.filename or "upload.tds", raw)
    wb = Workbook()
    ws = wb.active
    ws.title = "TRACES"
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
    ws.append(headers)
    for row in rows:
        ws.append([row.get(x, "") for x in headers])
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
        structured = files[0].raw_json or {}
    else:
        rows = _flatten_traces(structured or {})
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
    wb = Workbook()
    ws = wb.active
    ws.title = "TRACES"
    ws.append(headers)
    for row in rows:
        ws.append([row.get(x, "") for x in headers])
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


@router.get("/ingestion/transactions/saved/options")
def get_saved_transaction_options(
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _list_records(db, cid, "transaction")
    fy_set: set[str] = set()
    for row in rows:
        p = row.payload or {}
        for dt in (p.get("accounting_date"), p.get("invoice_date")):
            fy = _fy_from_date(dt)
            if fy:
                fy_set.add(fy)
    return {"fy": sorted(fy_set)}


@router.post("/ingestion/transactions/save-summary")
def get_transaction_save_summary(
    company_id: int,
    req: TransactionSaveSummaryRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    existing_rows = _list_records(db, cid, "transaction")
    existing_by_key: dict[str, dict[str, Any]] = {}
    for row in existing_rows:
        key = str(row.record_key or "").strip()
        if key and key not in existing_by_key:
            existing_by_key[key] = _json_safe(dict(row.payload or {}))

    counts: dict[str, int] = {"new": 0, "modified": 0, "duplicate": 0, "invalid": 0}
    items: list[dict[str, Any]] = []
    for index, source in enumerate(req.rows, start=1):
        payload = _json_safe(dict(source or {}))
        record_key = str(payload.get("record_key") or payload.get("voucher_no") or f"TXN-{index}").strip()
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
            errors_value = payload.get("errors")
            if isinstance(errors_value, list):
                validation_errors = [str(x).strip() for x in errors_value if str(x).strip()]
            if not validation_errors:
                validation_errors = ["Validation errors found in upload row."]
        else:
            existing_payload = existing_by_key.get(record_key, {})
            if existing_payload:
                for fld in sorted(set(existing_payload.keys()) | set(payload.keys())):
                    if str(existing_payload.get(fld, "")) != str(payload.get(fld, "")):
                        changed_fields.append(str(fld))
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
                "local_id": f"tx-summary-{index}-{record_key or 'row'}",
                "record_key": record_key,
                "voucher_no": str(payload.get("voucher_no") or ""),
                "accounting_date": str(payload.get("accounting_date") or ""),
                "invoice_date": str(payload.get("invoice_date") or ""),
                "party_name": str(payload.get("party_name") or ""),
                "party_pan": str(payload.get("party_pan") or ""),
                "section": str(payload.get("section") or ""),
                "amount": _safe_float(payload.get("amount"), _safe_float(payload.get("taxable_value"))),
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
        "count": len(items),
        "items": items,
        "summary": counts,
    }


@router.get("/ingestion/transactions/saved")
def load_saved_transactions(
    company_id: int,
    fy: str = "",
    basis: Literal["accounting", "invoice"] = "accounting",
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _list_records(db, cid, "transaction")
    out: list[dict[str, Any]] = []
    for row in rows:
        p = dict(row.payload or {})
        acc_fy = _fy_from_date(p.get("accounting_date"))
        inv_fy = _fy_from_date(p.get("invoice_date"))
        p["accounting_fy"] = acc_fy
        p["invoice_fy"] = inv_fy
        if fy:
            if basis == "accounting" and acc_fy != fy:
                continue
            if basis == "invoice" and inv_fy != fy:
                continue
        out.append(p)
    return {"found": len(out) > 0, "rows": out, "count": len(out), "filters": {"fy": fy or "ALL", "basis": basis}}


@router.delete("/ingestion/transactions/saved")
def delete_saved_transactions(
    company_id: int,
    req: TransactionDeleteRequest,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    keys = [str(k).strip() for k in req.record_keys if str(k).strip()]
    if not keys:
        return {"deleted": 0, "detail": "No record keys provided"}
    deleted = db.query(TdsRecord).filter(
        TdsRecord.company_id == cid,
        TdsRecord.record_type == "transaction",
        TdsRecord.record_key.in_(keys),
    ).delete(synchronize_session=False)
    db.commit()
    return {"deleted": deleted}


@router.post("/ingestion/{ingestion_type}/commit")
def commit_ingestion_rows(
    ingestion_type: Literal["transactions", "ledger", "traces"],
    company_id: int,
    req: IngestionCommitRequest,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    if not req.rows:
        raise HTTPException(status_code=400, detail="No rows provided for commit")

    mapping = {"transactions": "transaction", "ledger": "ledger_entry", "traces": "traces"}
    record_type = mapping[ingestion_type]
    inserted = 0
    skipped = 0
    challan_auto_created = 0
    challan_auto_updated = 0
    committed_rows: list[dict[str, Any]] = []
    actor = _user_actor(user)
    duplicates_info: list[dict[str, Any]] = []

    for row in req.rows:
        status = str(row.get("status") or "valid")
        if status == "ignored" and ingestion_type == "ledger":
            key = str(row.get("record_key") or f"{record_type}-{inserted + skipped + 1}")
            if _find_record(db, cid, record_type, key):
                skipped += 1
                continue
            ignored_payload = {**row, "status": "ignored"}
            _upsert_record(
                db,
                cid,
                TdsUpsert(
                    record_type=record_type,
                    record_key=key,
                    payload=ignored_payload,
                    amount=_safe_float(row.get("amount")),
                    status="ignored",
                    notes="Ignored during ledger ingestion",
                ),
            )
            inserted += 1
            continue
        if status != "valid":
            skipped += 1
            continue
        key = str(row.get("record_key") or row.get("voucher_no") or row.get("challan_no") or f"{record_type}-{inserted + skipped + 1}")
        existing = _find_record(db, cid, record_type, key)
        if existing:
            if ingestion_type == "transactions" and req.mode == "prompt":
                existing_payload = dict(existing.payload or {})
                incoming_payload = dict(row or {})
                changed_fields: list[str] = []
                for fld in set(existing_payload.keys()) | set(incoming_payload.keys()):
                    if str(existing_payload.get(fld, "")) != str(incoming_payload.get(fld, "")):
                        changed_fields.append(str(fld))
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
            if ingestion_type == "transactions" and req.mode == "overwrite":
                existing.payload = row
                existing.amount = _safe_float(row.get("amount"), _safe_float(row.get("deduction_amount")))
                existing.updated_at = datetime.utcnow()
                inserted += 1
                continue
            if ingestion_type == "transactions" and req.mode == "append":
                key = f"{key}-APPEND-{datetime.utcnow().strftime('%H%M%S%f')}"
                existing = None
            else:
                skipped += 1
                continue
        _upsert_record(
            db,
            cid,
            TdsUpsert(
                record_type=record_type,
                record_key=key,
                payload=row,
                amount=_safe_float(row.get("amount"), _safe_float(row.get("deduction_amount"))),
                notes=f"Committed via ingestion:{ingestion_type}",
            ),
        )
        if ingestion_type == "traces":
            result = _sync_challan_from_traces(db, cid, row, actor)
            if result == "created":
                challan_auto_created += 1
            elif result == "updated":
                challan_auto_updated += 1
            committed_rows.append(row)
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
        "challan_auto_created": challan_auto_created,
        "challan_auto_updated": challan_auto_updated,
        "traces_file_id": traces_file_id,
    }
    if ingestion_type == "transactions" and req.mode == "prompt" and duplicates_info:
        db.rollback()
        return {
            "conflict": True,
            "message": "Duplicate transaction records found",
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
            "name",
            "pan",
            "residential_status",
            "person_status",
            "pan_validity_status",
            "last_pan_validation_date",
        ]
    )
    ws.append(["Example Deductee", "ABCDE1234F", "Resident", "Individual", "validated", "2026-04-01"])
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
def compute_tds(company_id: int, req: ComputeRequest, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    _enforce_section_tagging(db, cid)
    tx_keys = {x.strip() for x in req.transaction_keys if str(x).strip()}
    result = _compute_transactions(db, cid, req.tolerance, req.round_off, tx_keys if tx_keys else None)
    return {"detail": "TDS computation completed", **result}


@router.get("/compute/transactions")
def list_computed_transactions(
    company_id: int,
    vendor: str | None = None,
    pan: str | None = None,
    section: str | None = None,
    threshold_status: str | None = None,
    computation_status: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
    rows = _list_records(db, cid, "transaction")
    out: list[dict[str, Any]] = []
    for row in rows:
        p = row.payload or {}
        item = {
            "transaction": row.record_key,
            "vendor": str(p.get("vendor_key") or p.get("vendor_code") or ""),
            "pan": str(p.get("vendor_pan") or ""),
            "section": str(p.get("section") or "UNMAPPED"),
            "threshold_status": str(p.get("threshold_status") or "not_passed"),
            "applied_rate": _safe_float(p.get("applied_rate")),
            "computed_amount": _safe_float(p.get("computed_amount")),
            "calculated_tds": _safe_float(p.get("calculated_tds")),
            "final_status": str(p.get("final_status") or "pending"),
            "special_flags": p.get("special_flags") or [],
            "errors": p.get("computation_audit", {}).get("validation_errors", []),
            "audit": p.get("computation_audit") or {},
        }
        if vendor and _normalize_key(vendor) not in _normalize_key(item["vendor"]):
            continue
        if pan and _normalize_key(pan) not in _normalize_key(item["pan"]):
            continue
        if section and _normalize_key(section) != _normalize_key(item["section"]):
            continue
        if threshold_status and _normalize_key(threshold_status) != _normalize_key(item["threshold_status"]):
            continue
        if computation_status and _normalize_key(computation_status) != _normalize_key(item["final_status"]):
            continue
        out.append(item)

    summary = {
        "total_transactions": len(out),
        "taxable_amount": round(sum(_safe_float(x["computed_amount"]) for x in out), 2),
        "computed_tds": round(sum(_safe_float(x["calculated_tds"]) for x in out), 2),
        "exceptions": sum(1 for x in out if x["final_status"] == "error"),
        "skipped_records": sum(1 for x in out if x["final_status"] == "skipped"),
    }
    return {"count": len(out), "rows": out, "summary": summary}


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

    db.commit()
    return {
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
    }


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
    if comparison_type == "traces_vs_applicable":
        return traces, applicable
    if comparison_type == "books_vs_applicable":
        return books, applicable
    return books, traces


def _variance_analysis_snapshot(
    db: Session,
    company_id: int,
    comparison_type: str,
    filters: dict[str, Any],
) -> dict[str, Any]:
    defaults = _variance_defaults(db, company_id)
    amount_tolerance = max(0.0, _safe_float(filters.get("amount_tolerance"), defaults["amount_tolerance"]))
    percentage_tolerance = max(0.0, _safe_float(filters.get("percentage_tolerance"), defaults["percentage_tolerance"]))
    round_off_limit = max(0.0, _safe_float(filters.get("round_off_limit"), defaults["round_off_limit"]))
    transactions = _list_records(db, company_id, "transaction")
    rows: list[dict[str, Any]] = []
    grouped_input: dict[str, dict[str, Any]] = {
        "pan": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "vendor": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "section": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
        "challan": defaultdict(lambda: {"group_key": "", "transactions": 0, "variance": 0.0, "acceptable": 0.0, "mismatch": 0}),
    }

    for tx in transactions:
        payload = tx.payload or {}
        lhs, rhs = _comparison_values(payload, comparison_type)
        variance = round(lhs - rhs, 2)
        base = abs(rhs)
        variance_pct = round((abs(variance) / base) * 100, 2) if base > 0 else (100.0 if abs(variance) > 0 else 0.0)
        tolerance_status = "within_tolerance" if (abs(variance) <= amount_tolerance or variance_pct <= percentage_tolerance) else "outside_tolerance"
        variance_status = "acceptable_variance" if tolerance_status == "within_tolerance" else "mismatch"
        round_off_suggestion = round(-variance, 2) if abs(variance) <= round_off_limit and tolerance_status == "outside_tolerance" else 0.0
        round_off_status = "suggested" if round_off_suggestion else "none"
        pan = _normalize_pan(payload.get("vendor_pan") or payload.get("pan")) or "UNKNOWN"
        vendor = str(payload.get("vendor_name") or payload.get("vendor_code") or payload.get("vendor_key") or "Unknown")
        section = str(payload.get("section") or "UNMAPPED")
        challan = str(payload.get("challan_no") or "UNASSIGNED")
        item = {
            "transaction": tx.record_key,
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
    snapshot = _challan_management_snapshot(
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


@router.get("/challan/summary")
def challan_summary(company_id: int, db: Session = Depends(get_db), _: LocalAuthUser = Depends(get_current_user)) -> dict[str, Any]:
    cid = _company_scope(company_id)
    snapshot = _challan_management_snapshot(db, cid)
    return {"rows": snapshot["rows"], "summary": snapshot["summary"], "books_not_in_traces": [], "traces_not_in_books": []}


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
