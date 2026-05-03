from __future__ import annotations

from collections import defaultdict
from csv import DictReader
from datetime import datetime
from decimal import Decimal
from hashlib import sha1
from io import BytesIO, StringIO
import re
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import Boolean, DateTime, Integer, JSON, Numeric, String, Text
from sqlalchemy.orm import Mapped, Session, mapped_column
from openpyxl import load_workbook

from app.core.database import Base, get_db
from app.core.security import LocalAuthUser, get_current_user

router = APIRouter(prefix="/api/compliance/tds", tags=["Compliance - TDS"])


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

PAN_REGEX = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
MASTER_TYPES: dict[str, str] = {
    "vendor": "vendor_master",
    "deductee": "deductee_master",
    "applicability": "applicability_master",
    "lower_deduction": "lower_deduction_master",
    "exclusion": "exclusion_master",
    "no_deduction": "no_deduction_master",
}


def _company_scope(company_id: int | None) -> int:
    if not company_id or company_id <= 0:
        raise HTTPException(status_code=400, detail="Missing company_id")
    return company_id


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


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _normalize_pan(value: Any) -> str:
    return str(value or "").strip().upper()


def _is_valid_pan(value: str) -> bool:
    return bool(PAN_REGEX.match(value))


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

    if area == "vendor":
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
        vendor_key = str(normalized.get("vendor_key") or normalized.get("vendor_code") or "").strip()
        pan = _normalize_pan(normalized.get("pan"))
        pan_status = str(normalized.get("pan_status") or "pending").strip().lower()
        if not vendor_key:
            raise HTTPException(status_code=400, detail="Linked vendor is required")
        if not _find_record(db, company_id, "vendor_master", vendor_key):
            raise HTTPException(status_code=400, detail="Linked vendor does not exist")
        if not pan or not _is_valid_pan(pan):
            raise HTTPException(status_code=400, detail="Valid PAN is required")
        if pan_status not in {"validated", "invalid", "pending"}:
            raise HTTPException(status_code=400, detail="PAN status must be validated, invalid, or pending")
        normalized.update(
            {
                "vendor_key": vendor_key,
                "pan": pan,
                "pan_as_per_traces": _normalize_pan(normalized.get("pan_as_per_traces") or pan),
                "pan_status": pan_status,
                "reconciliation_pan_mapping": bool(normalized.get("reconciliation_pan_mapping", True)),
            }
        )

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


def _parse_file_rows(file_name: str, raw: bytes) -> list[dict[str, Any]]:
    lower_name = file_name.lower()
    if lower_name.endswith(".csv") or lower_name.endswith(".tds"):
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
                item[header] = r[idx] if idx < len(r) else None
            out.append(item)
        return out
    raise HTTPException(status_code=400, detail="Unsupported file type. Use CSV, Excel, or .tds")


def _row_hash(parts: list[Any]) -> str:
    raw = "|".join(str(x or "").strip().lower() for x in parts)
    return sha1(raw.encode("utf-8")).hexdigest()[:20]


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
                row_data=err.get("row_data") or {},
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
    vendors = {_normalize_key(v.record_key) for v in _list_records(db, company_id, "vendor_master")}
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
        voucher_no = str(payload.get("voucher_no") or payload.get("id") or "").strip()
        vendor_code = str(payload.get("vendor_code") or payload.get("vendor_pan") or "").strip()
        expense_category = str(payload.get("expense_category") or "").strip()
        section = str(payload.get("section") or payload.get("tds_section") or "").strip()
        amount = _safe_float(payload.get("amount"))
        books_tds = _safe_float(payload.get("books_tds") or payload.get("tds_amount"))
        mapped_section = category_to_section.get(_normalize_key(expense_category), "")
        final_section = section or mapped_section
        record_key = voucher_no or f"TXN-{index}"
        dup_hash = _row_hash([voucher_no, vendor_code, amount, books_tds, expense_category])

        row_errors: list[tuple[str, str]] = []
        if not final_section:
            row_errors.append(("MISSING_SECTION", "Mandatory TDS section is missing"))
        if not vendor_code or _normalize_key(vendor_code) not in vendors:
            row_errors.append(("INVALID_VENDOR", "Vendor not found in Vendor Master"))
        if amount <= 0:
            row_errors.append(("INVALID_AMOUNT", "Amount should be greater than zero"))
        if dup_hash in seen or record_key in existing_keys:
            row_errors.append(("DUPLICATE", "Duplicate transaction detected"))
            duplicates.append(index)
        seen.add(dup_hash)

        normalized = {
            **payload,
            "record_key": record_key,
            "voucher_no": voucher_no or record_key,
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


def _validate_traces(db: Session, company_id: int, rows: list[dict[str, Any]]) -> dict[str, Any]:
    allowed_sections = {r.record_key for r in _list_records(db, company_id, "applicability_master")}
    existing_keys = {r.record_key for r in _list_records(db, company_id, "traces")}
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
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
        if not section or (allowed_sections and section not in allowed_sections):
            row_errors.append(("INVALID_SECTION", "Section code is invalid"))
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
            "traces_tds": _safe_float(payload.get("traces_tds"), deduction),
            "status": "invalid" if row_errors else "valid",
        }
        preview.append(normalized)
        for code, msg in row_errors:
            errors.append({"row_number": index, "error_code": code, "message": msg, "row_data": normalized})

    return {"preview_rows": preview, "errors": errors}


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
    rows = _parse_file_rows(file.filename or "upload.csv", raw)
    upload_id = f"{ingestion_type}-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}"

    if ingestion_type == "transactions":
        result = _validate_transactions(db, cid, rows)
    elif ingestion_type == "ledger":
        result = _validate_ledger(db, cid, rows)
    else:
        result = _validate_traces(db, cid, rows)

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
        "duplicates": result.get("duplicates", []),
        "ignored_rows": result.get("ignored_rows", []),
    }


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
    actor = _user_actor(user)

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
        inserted += 1

    summary = {
        "inserted": inserted,
        "skipped": skipped,
        "committed_rows": inserted + skipped,
        "challan_auto_created": challan_auto_created,
        "challan_auto_updated": challan_auto_updated,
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
    q: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    cid = _company_scope(company_id)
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
    cid = _company_scope(company_id)
    actor = _user_actor(user)
    record_type = _master_type_or_404(area)
    existing = _find_record(db, cid, record_type, req.record_key)
    validated_payload = _validate_master_payload(db, cid, area, req.record_key, req.payload, existing)
    row = _upsert_record(
        db,
        cid,
        TdsUpsert(
            record_type=record_type,
            record_key=req.record_key,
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
        entity_key=req.record_key,
        status="saved",
        details={"area": area},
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
        details={"inserted": inserted, "updated": updated, "skipped": skipped},
    )
    db.commit()
    return {"detail": "Upload committed", "inserted": inserted, "updated": updated, "skipped": skipped}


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
