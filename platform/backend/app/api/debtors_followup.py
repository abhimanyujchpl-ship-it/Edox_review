from __future__ import annotations

import csv
import io
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import re
from typing import Any, Literal

import pandas as pd
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings as get_app_settings
from app.core.license_access import resolve_user_workspace
from app.core.permissions import evaluate_access, has_entity_access
from app.core.security import LocalAuthUser, get_current_user
from app.models import debtors_followup as models
from app.models.system_setting import SystemSetting
from app.models.tenancy import WorkspaceLicense
from app.services.email_service import build_debtors_followup_email, send_email

router = APIRouter(prefix="/api/debtors-followup", tags=["Debtors Follow-up"])

MODULE_KEY = "debtors_followup"
SETTING_KEY = "debtors_followup.settings"
CLOSING_CATEGORY_KEYS = {"CLOSED_FULLY_PAID", "CLOSED_WRITE_OFF_ADJUSTMENT"}
ENTITY_ACCESS_ALIASES: dict[str, set[str]] = {
    "followup_execution": {"execution"},
    "execution": {"followup_execution"},
}
AUTO_CATEGORIES = [
    {
        "category_key": "PENDING_FIRST_CALL",
        "category_name": "Pending First Call",
        "description": "Initial outreach pending",
        "default_next_followup_days": 1,
        "escalation_flag": False,
        "color_code": "#64748b",
    },
    {
        "category_key": "NO_RESPONSE",
        "category_name": "No Response",
        "description": "No customer response",
        "default_next_followup_days": 2,
        "escalation_flag": False,
        "color_code": "#f59e0b",
    },
    {
        "category_key": "PROMISE_TO_PAY",
        "category_name": "Promise To Pay",
        "description": "Customer committed payment",
        "default_next_followup_days": 3,
        "escalation_flag": False,
        "color_code": "#22c55e",
    },
    {
        "category_key": "PART_PAYMENT_RECEIVED",
        "category_name": "Part Payment Received",
        "description": "Partial payment collected",
        "default_next_followup_days": 2,
        "escalation_flag": False,
        "color_code": "#14b8a6",
    },
    {
        "category_key": "DISPUTE_RAISED",
        "category_name": "Dispute Raised",
        "description": "Invoice dispute raised",
        "default_next_followup_days": 7,
        "escalation_flag": False,
        "color_code": "#ef4444",
    },
    {
        "category_key": "CREDIT_NOTE_REQUESTED",
        "category_name": "Credit Note Requested",
        "description": "Credit note requested by customer",
        "default_next_followup_days": 5,
        "escalation_flag": False,
        "color_code": "#8b5cf6",
    },
    {
        "category_key": "ON_HOLD_MANAGEMENT",
        "category_name": "On Hold Management",
        "description": "Temporarily on management hold",
        "default_next_followup_days": 5,
        "escalation_flag": False,
        "color_code": "#0ea5e9",
    },
    {
        "category_key": "ESCALATED",
        "category_name": "Escalated",
        "description": "Escalated for intervention",
        "default_next_followup_days": 2,
        "escalation_flag": True,
        "color_code": "#dc2626",
    },
    {
        "category_key": "CLOSED_FULLY_PAID",
        "category_name": "Closed Fully Paid",
        "description": "Closed as fully paid",
        "default_next_followup_days": None,
        "escalation_flag": False,
        "color_code": "#16a34a",
    },
    {
        "category_key": "CLOSED_WRITE_OFF_ADJUSTMENT",
        "category_name": "Closed Write-off / Adjustment",
        "description": "Closed through adjustment/write-off",
        "default_next_followup_days": None,
        "escalation_flag": False,
        "color_code": "#334155",
    },
    {
        "category_key": "EMAIL_SENT",
        "category_name": "Email Sent",
        "description": "Email follow-up sent",
        "default_next_followup_days": 2,
        "escalation_flag": False,
        "color_code": "#6366f1",
    },
]
DEFAULT_BUCKETS = [
    {"bucket_name": "0-30", "min_days": 0, "max_days": 30, "display_order": 1},
    {"bucket_name": "31-60", "min_days": 31, "max_days": 60, "display_order": 2},
    {"bucket_name": "61-90", "min_days": 61, "max_days": 90, "display_order": 3},
    {"bucket_name": "91-120", "min_days": 91, "max_days": 120, "display_order": 4},
    {"bucket_name": "121+", "min_days": 121, "max_days": None, "display_order": 5},
]
DEFAULT_SETTINGS = {
    "aging_base": "due_date",
    "no_response_escalation_count": 3,
    "default_dispute_next_days": 7,
}
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$", re.IGNORECASE)
PAN_PATTERN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$", re.IGNORECASE)
PINCODE_PATTERN = re.compile(r"^[0-9]{6}$")


@dataclass
class AccessContext:
    user: LocalAuthUser
    workspace: WorkspaceLicense


class SalesRepCreate(BaseModel):
    name: str | None = None
    rep_name: str | None = None
    email: str | None = None
    mobile: str | None = None
    phone: str | None = None
    employee_code: str | None = None
    location: str | None = None
    branch: str | None = None
    designation: str | None = None
    notes: str | None = None
    status: Literal["active", "inactive"] = "active"


class SalesRepUpdate(BaseModel):
    name: str | None = None
    rep_name: str | None = None
    email: str | None = None
    mobile: str | None = None
    phone: str | None = None
    employee_code: str | None = None
    location: str | None = None
    branch: str | None = None
    designation: str | None = None
    notes: str | None = None
    status: Literal["active", "inactive"] | None = None


class CustomerCreate(BaseModel):
    customer_name: str | None = None
    debtor_name: str | None = None
    name: str | None = None
    customer_code: str | None = None
    legal_name: str | None = None
    gstin: str | None = None
    pan: str | None = None
    location: str | None = None
    branch: str | None = None
    customer_type: str | None = None
    custom_tag_1: str | None = None
    custom_tag_2: str | None = None
    tags: list[str] | str | None = None
    primary_contact_name: str | None = None
    contact_person: str | None = None
    primary_mobile: str | None = None
    phone: str | None = None
    primary_email: str | None = None
    email: str | None = None
    alternate_phone: str | None = None
    alternate_contact_details: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    assigned_sales_rep_id: int | None = None
    credit_limit: Any = None
    payment_terms: str | None = None
    opening_outstanding: Any = None
    notes: str | None = None
    status: Literal["active", "inactive"] = "active"


class CustomerUpdate(BaseModel):
    customer_name: str | None = None
    debtor_name: str | None = None
    name: str | None = None
    customer_code: str | None = None
    legal_name: str | None = None
    gstin: str | None = None
    pan: str | None = None
    location: str | None = None
    branch: str | None = None
    customer_type: str | None = None
    custom_tag_1: str | None = None
    custom_tag_2: str | None = None
    tags: list[str] | str | None = None
    primary_contact_name: str | None = None
    contact_person: str | None = None
    primary_mobile: str | None = None
    phone: str | None = None
    primary_email: str | None = None
    email: str | None = None
    alternate_phone: str | None = None
    alternate_contact_details: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    assigned_sales_rep_id: int | None = None
    credit_limit: Any = None
    payment_terms: str | None = None
    opening_outstanding: Any = None
    notes: str | None = None
    status: Literal["active", "inactive"] | None = None


class FollowupCategoryCreate(BaseModel):
    category_key: str
    category_name: str
    description: str | None = None
    default_next_followup_days: int | None = None
    escalation_flag: bool = False
    color_code: str | None = None
    status: Literal["active", "inactive"] = "active"


class FollowupCategoryUpdate(BaseModel):
    category_name: str | None = None
    description: str | None = None
    default_next_followup_days: int | None = None
    escalation_flag: bool | None = None
    color_code: str | None = None
    status: Literal["active", "inactive"] | None = None


class AgingBucketCreate(BaseModel):
    bucket_name: str
    min_days: int
    max_days: int | None = None
    display_order: int


class AgingBucketUpdate(BaseModel):
    bucket_name: str | None = None
    min_days: int | None = None
    max_days: int | None = None
    display_order: int | None = None


class HolidayCreate(BaseModel):
    holiday_date: date
    holiday_name: str
    description: str | None = None


class HolidayUpdate(BaseModel):
    holiday_date: date | None = None
    holiday_name: str | None = None
    description: str | None = None


class ExclusionRuleCreate(BaseModel):
    rule_name: str
    customer_id: int | None = None
    min_amount: Decimal | None = None
    max_amount: Decimal | None = None
    from_invoice_date: date | None = None
    to_invoice_date: date | None = None
    reason: str | None = None
    is_active: bool = True


class ExclusionRuleUpdate(BaseModel):
    rule_name: str | None = None
    customer_id: int | None = None
    min_amount: Decimal | None = None
    max_amount: Decimal | None = None
    from_invoice_date: date | None = None
    to_invoice_date: date | None = None
    reason: str | None = None
    is_active: bool | None = None


class PinPayload(BaseModel):
    customer_id: int


class FollowupSavePayload(BaseModel):
    customer_id: int
    invoice_ids: list[int] = Field(default_factory=list)
    invoice_list: list[int] = Field(default_factory=list)
    followup_category_id: int
    remark: str
    next_followup_date: date | None = None
    call_start_time: datetime | None = None
    call_end_time: datetime | None = None
    source: Literal["auto_list", "manual"] = "auto_list"
    apply_to_all_outstanding: bool = False


class FollowupPatchPayload(BaseModel):
    remark: str | None = None
    followup_category_id: int | None = None
    next_followup_date: date | None = None
    call_start_time: datetime | None = None
    call_end_time: datetime | None = None


class FollowupEmailPayload(BaseModel):
    customer_id: int
    invoice_ids: list[int] = Field(default_factory=list)
    to_email: str | None = None
    subject: str
    body: str


class CustomerContactUpdate(BaseModel):
    primary_contact_name: str | None = None
    primary_mobile: str | None = None
    primary_email: str | None = None
    alternate_contact_details: str | None = None


class SettingsUpdatePayload(BaseModel):
    aging_base: Literal["invoice_date", "due_date"] | None = None
    no_response_escalation_count: int | None = None
    default_dispute_next_days: int | None = None


def _clean(value: Any) -> str:
    try:
        if pd.isna(value):
            return ""
    except (TypeError, ValueError):
        pass
    return str(value or "").strip()


def _clean_or_none(value: Any) -> str | None:
    text = _clean(value)
    return text or None


def _validate_optional_email(value: Any) -> str | None:
    email = _clean_or_none(value)
    if email and not EMAIL_PATTERN.match(email):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    return email


def _validate_optional_phone(value: Any) -> str | None:
    phone = _clean_or_none(value)
    if phone and not re.fullmatch(r"\+?[0-9][0-9\s().-]{6,24}", phone):
        raise HTTPException(status_code=422, detail="Enter a valid phone number.")
    return phone


def _validate_optional_gstin(value: Any) -> str | None:
    gstin = _clean_or_none(value)
    if gstin and not GSTIN_PATTERN.match(gstin):
        raise HTTPException(status_code=422, detail="Enter a valid GSTIN.")
    return gstin.upper() if gstin else None


def _validate_optional_pan(value: Any) -> str | None:
    pan = _clean_or_none(value)
    if pan and not PAN_PATTERN.match(pan):
        raise HTTPException(status_code=422, detail="Enter a valid PAN.")
    return pan.upper() if pan else None


def _validate_optional_pincode(value: Any) -> str | None:
    pincode = _clean_or_none(value)
    if pincode and not PINCODE_PATTERN.match(pincode):
        raise HTTPException(status_code=422, detail="Enter a valid pincode.")
    return pincode


def _optional_decimal(value: Any, field_name: str) -> Decimal | None:
    if value is None or _clean(value) == "":
        return None
    try:
        return Decimal(str(value).replace(",", "")).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise HTTPException(status_code=422, detail=f"{field_name} must be numeric.")


def _clean_tags(value: Any) -> list[str] | None:
    if value is None:
        return None
    if isinstance(value, str):
        parts = value.split(",")
    elif isinstance(value, list):
        parts = value
    else:
        raise HTTPException(status_code=422, detail="Tags must be a list or comma-separated text.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in parts:
        tag = _clean(raw)
        key = tag.lower()
        if tag and key not in seen:
            seen.add(key)
            cleaned.append(tag)
    return cleaned or None


def _sales_rep_name(payload: SalesRepCreate | SalesRepUpdate, *, required: bool) -> str | None:
    value = _clean(getattr(payload, "name", None) or getattr(payload, "rep_name", None))
    if required and not value:
        raise HTTPException(status_code=422, detail="Sales Rep Name is required.")
    return value or None


def _sales_rep_location(payload: SalesRepCreate | SalesRepUpdate) -> str | None:
    return _clean_or_none(getattr(payload, "location", None) or getattr(payload, "branch", None))


def _sales_rep_mobile(payload: SalesRepCreate | SalesRepUpdate) -> str | None:
    return _validate_optional_phone(getattr(payload, "mobile", None) or getattr(payload, "phone", None))


def _ensure_unique_sales_rep_fields(
    db: Session,
    workspace_id: int,
    *,
    email: str | None,
    employee_code: str | None,
    exclude_id: int | None = None,
) -> None:
    if email:
        query = (
            db.query(models.DebtorSalesRep.id)
            .filter(models.DebtorSalesRep.workspace_id == workspace_id)
            .filter(func.lower(models.DebtorSalesRep.email) == email.lower())
        )
        if exclude_id:
            query = query.filter(models.DebtorSalesRep.id != exclude_id)
        if query.first():
            raise HTTPException(status_code=409, detail="A sales representative with this email already exists.")
    if employee_code:
        query = (
            db.query(models.DebtorSalesRep.id)
            .filter(models.DebtorSalesRep.workspace_id == workspace_id)
            .filter(func.lower(models.DebtorSalesRep.employee_code) == employee_code.lower())
        )
        if exclude_id:
            query = query.filter(models.DebtorSalesRep.id != exclude_id)
        if query.first():
            raise HTTPException(status_code=409, detail="A sales representative with this employee code already exists.")


def _customer_name(payload: CustomerCreate | CustomerUpdate, *, required: bool) -> str | None:
    value = _clean(
        getattr(payload, "customer_name", None)
        or getattr(payload, "debtor_name", None)
        or getattr(payload, "name", None)
    )
    if required and not value:
        raise HTTPException(status_code=422, detail="Customer/Debtor Name is required.")
    return value or None


def _customer_location(payload: CustomerCreate | CustomerUpdate) -> str | None:
    return _clean_or_none(getattr(payload, "location", None) or getattr(payload, "branch", None))


def _customer_contact_name(payload: CustomerCreate | CustomerUpdate) -> str | None:
    return _clean_or_none(getattr(payload, "primary_contact_name", None) or getattr(payload, "contact_person", None))


def _customer_phone(payload: CustomerCreate | CustomerUpdate) -> str | None:
    return _validate_optional_phone(getattr(payload, "primary_mobile", None) or getattr(payload, "phone", None))


def _customer_email(payload: CustomerCreate | CustomerUpdate) -> str | None:
    return _validate_optional_email(getattr(payload, "primary_email", None) or getattr(payload, "email", None))


def _ensure_sales_rep_in_workspace(db: Session, workspace_id: int, sales_rep_id: int | None) -> None:
    if not sales_rep_id:
        return
    exists = (
        db.query(models.DebtorSalesRep.id)
        .filter(models.DebtorSalesRep.workspace_id == workspace_id)
        .filter(models.DebtorSalesRep.id == sales_rep_id)
        .first()
    )
    if not exists:
        raise HTTPException(status_code=422, detail="Assigned Sales Representative is not valid for this workspace.")


def _get_customer_in_workspace(
    db: Session,
    workspace_id: int,
    customer_id: int | None,
    *,
    detail: str = "Customer is not valid for this workspace.",
) -> models.DebtorCustomer | None:
    if not customer_id:
        return None
    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == workspace_id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=422, detail=detail)
    return row


def _ensure_unique_customer_code(
    db: Session,
    workspace_id: int,
    customer_code: str | None,
    *,
    exclude_id: int | None = None,
) -> None:
    if not customer_code:
        return
    query = (
        db.query(models.DebtorCustomer.id)
        .filter(models.DebtorCustomer.workspace_id == workspace_id)
        .filter(func.lower(models.DebtorCustomer.customer_code) == customer_code.lower())
    )
    if exclude_id:
        query = query.filter(models.DebtorCustomer.id != exclude_id)
    if query.first():
        raise HTTPException(status_code=409, detail="A debtor/customer with this customer code already exists.")


def _collect_customer_emails(customer: models.DebtorCustomer) -> set[str]:
    emails: set[str] = set()
    primary = _clean(customer.primary_email).lower()
    if primary and EMAIL_PATTERN.match(primary):
        emails.add(primary)
    alternate = _clean(customer.alternate_contact_details)
    if alternate:
        for token in re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", alternate):
            normalized = _clean(token).lower()
            if EMAIL_PATTERN.match(normalized):
                emails.add(normalized)
    return emails


def _norm_key(value: Any) -> str:
    return _clean(value).lower().replace("-", "_").replace(" ", "_")


def _norm_customer_key(value: Any) -> str:
    return " ".join(_clean(value).lower().split())


def _to_decimal(value: Any, field_name: str) -> Decimal:
    if value is None or _clean(value) == "":
        raise HTTPException(status_code=422, detail=f"{field_name} is required.")
    try:
        dec = Decimal(str(value).replace(",", "")).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise HTTPException(status_code=422, detail=f"{field_name} must be numeric.")
    return dec


def _to_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    raw = _clean(value)
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date()
    except ValueError:
        pass
    for fmt in ("%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%m/%d/%Y", "%m-%d-%Y"):
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def _to_datetime(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    raw = _clean(value)
    if not raw:
        return None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _decimal_to_float(value: Decimal | None) -> float:
    if value is None:
        return 0.0
    return float(value)


def _normalize_entity(entity: str) -> str:
    return _clean(entity).lower().replace("-", "_").replace(" ", "_")


def _entity_candidates(entity: str, extra_entities: list[str] | None = None) -> list[str]:
    candidates: list[str] = []
    seen: set[str] = set()

    def _add(value: str) -> None:
        normalized = _normalize_entity(value)
        if normalized and normalized not in seen:
            seen.add(normalized)
            candidates.append(normalized)

    _add(entity)
    for alias in ENTITY_ACCESS_ALIASES.get(_normalize_entity(entity), set()):
        _add(alias)
    for extra in extra_entities or []:
        _add(extra)
        for alias in ENTITY_ACCESS_ALIASES.get(_normalize_entity(extra), set()):
            _add(alias)
    return candidates


def _require_access(
    entity: str,
    action: str,
    *,
    extra_entities: list[str] | None = None,
    denied_entity: str | None = None,
):
    def _dependency(
        request: Request,
        db: Session = Depends(get_db),
        user: LocalAuthUser = Depends(get_current_user),
    ) -> AccessContext:
        workspace = resolve_user_workspace(db=db, user_id=user.id, request=request)
        evaluate_access(user, MODULE_KEY, action)
        candidates = _entity_candidates(entity, extra_entities=extra_entities)
        if not any(has_entity_access(user, MODULE_KEY, candidate) for candidate in candidates):
            target = _normalize_entity(denied_entity or entity)
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied for {MODULE_KEY} > {target}",
            )
        return AccessContext(user=user, workspace=workspace)

    return _dependency


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _get_settings(db: Session, workspace_id: int) -> dict[str, Any]:
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.workspace_id == workspace_id)
        .filter(SystemSetting.key == SETTING_KEY)
        .first()
    )
    if not row or not isinstance(row.value_json, dict):
        return dict(DEFAULT_SETTINGS)
    merged = dict(DEFAULT_SETTINGS)
    merged.update(row.value_json or {})
    if merged.get("aging_base") not in {"invoice_date", "due_date"}:
        merged["aging_base"] = DEFAULT_SETTINGS["aging_base"]
    try:
        merged["no_response_escalation_count"] = max(int(merged.get("no_response_escalation_count", 3)), 1)
    except (TypeError, ValueError):
        merged["no_response_escalation_count"] = 3
    try:
        merged["default_dispute_next_days"] = max(int(merged.get("default_dispute_next_days", 7)), 1)
    except (TypeError, ValueError):
        merged["default_dispute_next_days"] = 7
    return merged


def _set_settings(db: Session, workspace_id: int, values: dict[str, Any]) -> dict[str, Any]:
    current = _get_settings(db, workspace_id)
    current.update(values)
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.workspace_id == workspace_id)
        .filter(SystemSetting.key == SETTING_KEY)
        .first()
    )
    if not row:
        row = SystemSetting(workspace_id=workspace_id, key=SETTING_KEY, value_json=current)
    else:
        row.value_json = current
    db.add(row)
    db.flush()
    return current


def _ensure_default_categories(db: Session, workspace_id: int) -> None:
    existing = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == workspace_id)
        .all()
    )
    existing_by_key = {_norm_key(item.category_key): item for item in existing}
    changed = False
    for row in AUTO_CATEGORIES:
        key = _norm_key(row["category_key"])
        item = existing_by_key.get(key)
        if item:
            continue
        db.add(
            models.DebtorFollowupCategory(
                workspace_id=workspace_id,
                category_key=row["category_key"],
                category_name=row["category_name"],
                description=row["description"],
                default_next_followup_days=row["default_next_followup_days"],
                escalation_flag=bool(row["escalation_flag"]),
                color_code=row["color_code"],
                status="active",
            )
        )
        changed = True
    if changed:
        db.flush()


def _ensure_default_aging_buckets(db: Session, workspace_id: int) -> None:
    count = (
        db.query(models.DebtorAgingBucket.id)
        .filter(models.DebtorAgingBucket.workspace_id == workspace_id)
        .count()
    )
    if count > 0:
        return
    for row in DEFAULT_BUCKETS:
        db.add(
            models.DebtorAgingBucket(
                workspace_id=workspace_id,
                bucket_name=row["bucket_name"],
                min_days=row["min_days"],
                max_days=row["max_days"],
                display_order=row["display_order"],
            )
        )
    db.flush()


def _serialize_sales_rep(item: models.DebtorSalesRep) -> dict[str, Any]:
    return {
        "id": item.id,
        "name": item.name,
        "rep_name": item.name,
        "email": item.email,
        "mobile": item.mobile,
        "phone": item.mobile,
        "employee_code": item.employee_code,
        "location": item.location,
        "branch": item.location,
        "designation": item.designation,
        "notes": item.notes,
        "status": item.status,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_customer(item: models.DebtorCustomer) -> dict[str, Any]:
    return {
        "id": item.id,
        "customer_name": item.customer_name,
        "debtor_name": item.customer_name,
        "customer_code": item.customer_code,
        "legal_name": item.legal_name,
        "gstin": item.gstin,
        "pan": item.pan,
        "location": item.location,
        "branch": item.location,
        "customer_type": item.customer_type,
        "custom_tag_1": item.custom_tag_1,
        "custom_tag_2": item.custom_tag_2,
        "tags": item.tags or [],
        "primary_contact_name": item.primary_contact_name,
        "contact_person": item.primary_contact_name,
        "primary_mobile": item.primary_mobile,
        "phone": item.primary_mobile,
        "primary_email": item.primary_email,
        "email": item.primary_email,
        "alternate_phone": item.alternate_phone,
        "alternate_contact_details": item.alternate_contact_details,
        "address": item.address,
        "city": item.city,
        "state": item.state,
        "pincode": item.pincode,
        "assigned_sales_rep_id": item.assigned_sales_rep_id,
        "credit_limit": _decimal_to_float(item.credit_limit),
        "payment_terms": item.payment_terms,
        "opening_outstanding": _decimal_to_float(item.opening_outstanding),
        "notes": item.notes,
        "status": item.status,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_category(item: models.DebtorFollowupCategory) -> dict[str, Any]:
    return {
        "id": item.id,
        "category_key": item.category_key,
        "category_name": item.category_name,
        "description": item.description,
        "default_next_followup_days": item.default_next_followup_days,
        "escalation_flag": item.escalation_flag,
        "color_code": item.color_code,
        "status": item.status,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_bucket(item: models.DebtorAgingBucket) -> dict[str, Any]:
    return {
        "id": item.id,
        "bucket_name": item.bucket_name,
        "min_days": item.min_days,
        "max_days": item.max_days,
        "display_order": item.display_order,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_holiday(item: models.DebtorHoliday) -> dict[str, Any]:
    return {
        "id": item.id,
        "holiday_date": item.holiday_date,
        "holiday_name": item.holiday_name,
        "description": item.description,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_exclusion_rule(item: models.DebtorExclusionRule) -> dict[str, Any]:
    return {
        "id": item.id,
        "rule_name": item.rule_name,
        "customer_id": item.customer_id,
        "min_amount": _decimal_to_float(item.min_amount),
        "max_amount": _decimal_to_float(item.max_amount),
        "from_invoice_date": item.from_invoice_date,
        "to_invoice_date": item.to_invoice_date,
        "reason": item.reason,
        "is_active": item.is_active,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _serialize_upload_batch(item: models.DebtorUploadBatch) -> dict[str, Any]:
    return {
        "id": item.id,
        "upload_date": item.upload_date,
        "uploaded_by": item.uploaded_by,
        "file_name": item.file_name,
        "upload_type": item.upload_type,
        "status": item.status,
        "total_records": item.total_records,
        "new_entries_count": item.new_entries_count,
        "closed_entries_count": item.closed_entries_count,
        "value_changed_count": item.value_changed_count,
        "preview_payload": item.preview_payload or {},
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _validate_aging_bucket_ranges(rows: list[dict[str, Any]]) -> None:
    open_ended = 0
    intervals: list[tuple[int, int | None]] = []
    for row in rows:
        min_days = int(row["min_days"])
        max_days = row["max_days"]
        if max_days is not None:
            max_days = int(max_days)
            if min_days > max_days:
                raise HTTPException(status_code=422, detail="min_days must be <= max_days.")
        else:
            open_ended += 1
        intervals.append((min_days, max_days))
    if open_ended > 1:
        raise HTTPException(status_code=422, detail="Only one open-ended aging bucket is allowed.")

    sorted_intervals = sorted(intervals, key=lambda item: item[0])
    for i in range(len(sorted_intervals)):
        a_min, a_max = sorted_intervals[i]
        a_max_cmp = a_max if a_max is not None else 10**9
        for j in range(i + 1, len(sorted_intervals)):
            b_min, b_max = sorted_intervals[j]
            b_max_cmp = b_max if b_max is not None else 10**9
            if not (a_max_cmp < b_min or b_max_cmp < a_min):
                raise HTTPException(status_code=422, detail="Aging bucket ranges must not overlap.")


def _load_buckets(db: Session, workspace_id: int) -> list[models.DebtorAgingBucket]:
    return (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == workspace_id)
        .order_by(models.DebtorAgingBucket.display_order.asc(), models.DebtorAgingBucket.id.asc())
        .all()
    )


def _resolve_bucket(aging_days: int, buckets: list[models.DebtorAgingBucket]) -> models.DebtorAgingBucket | None:
    for bucket in buckets:
        if aging_days < int(bucket.min_days):
            continue
        max_days = bucket.max_days
        if max_days is not None and aging_days > int(max_days):
            continue
        return bucket
    return None


def _calc_aging_days(
    settings: dict[str, Any],
    invoice_date: date | None,
    due_date: date | None,
    balance_as_on_date: date | None,
    pending_from: date | None,
) -> int:
    today = date.today()
    base = None
    if settings.get("aging_base") == "invoice_date":
        base = invoice_date or due_date or balance_as_on_date or pending_from
    else:
        base = due_date or invoice_date or balance_as_on_date or pending_from
    if not base:
        return 0
    return max((today - base).days, 0)


def _get_latest_accepted_batch(
    db: Session,
    workspace_id: int,
    upload_type: str | None = None,
    exclude_batch_id: int | None = None,
) -> models.DebtorUploadBatch | None:
    query = (
        db.query(models.DebtorUploadBatch)
        .filter(models.DebtorUploadBatch.workspace_id == workspace_id)
        .filter(models.DebtorUploadBatch.status == "accepted")
    )
    if upload_type:
        query = query.filter(models.DebtorUploadBatch.upload_type == upload_type)
    if exclude_batch_id:
        query = query.filter(models.DebtorUploadBatch.id != exclude_batch_id)
    return query.order_by(models.DebtorUploadBatch.upload_date.desc(), models.DebtorUploadBatch.id.desc()).first()


def _build_transaction_key(upload_type: str, customer_name: str, invoice_no: str | None) -> str:
    if upload_type == "bill_wise":
        return f"{_norm_customer_key(customer_name)}|{_clean(invoice_no).lower()}"
    return _norm_customer_key(customer_name)


def _load_previous_key_map(db: Session, workspace_id: int, upload_type: str) -> dict[str, dict[str, Any]]:
    previous_batch = _get_latest_accepted_batch(db, workspace_id, upload_type=upload_type)
    if not previous_batch:
        return {}
    rows = (
        db.query(
            models.DebtorTransaction,
            models.DebtorCustomer.customer_name,
        )
        .join(models.DebtorCustomer, models.DebtorCustomer.id == models.DebtorTransaction.customer_id)
        .filter(models.DebtorTransaction.workspace_id == workspace_id)
        .filter(models.DebtorTransaction.source_upload_id == previous_batch.id)
        .filter(models.DebtorTransaction.change_status != "closed")
        .all()
    )
    output: dict[str, dict[str, Any]] = {}
    for tx, customer_name in rows:
        key = _build_transaction_key(upload_type, customer_name or "", tx.invoice_no)
        if not key:
            continue
        if upload_type == "balance_wise" and key in output:
            output[key]["outstanding_amount"] = Decimal(output[key]["outstanding_amount"]) + Decimal(tx.outstanding_amount or 0)
            continue
        output[key] = {
            "transaction_id": tx.id,
            "customer_id": tx.customer_id,
            "customer_name": customer_name,
            "invoice_no": tx.invoice_no,
            "invoice_date": tx.invoice_date,
            "due_date": tx.due_date,
            "balance_as_on_date": tx.balance_as_on_date,
            "pending_from": tx.pending_from,
            "original_amount": Decimal(tx.original_amount or 0),
            "outstanding_amount": Decimal(tx.outstanding_amount or 0),
            "aging_days": int(tx.aging_days or 0),
            "aging_bucket_id": tx.aging_bucket_id,
            "assigned_sales_rep_id": tx.assigned_sales_rep_id,
        }
    return output


def _get_or_create_customer(
    db: Session,
    workspace_id: int,
    customer_name: str,
    customer_code: str | None,
    assigned_sales_rep_id: int | None,
) -> models.DebtorCustomer:
    code = _clean_or_none(customer_code)
    if code:
        row = (
            db.query(models.DebtorCustomer)
            .filter(models.DebtorCustomer.workspace_id == workspace_id)
            .filter(func.lower(models.DebtorCustomer.customer_code) == code.lower())
            .first()
        )
        if row:
            if assigned_sales_rep_id and not row.assigned_sales_rep_id:
                row.assigned_sales_rep_id = assigned_sales_rep_id
                db.add(row)
            return row

    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == workspace_id)
        .filter(func.lower(models.DebtorCustomer.customer_name) == customer_name.lower())
        .first()
    )
    if row:
        if code and not row.customer_code:
            row.customer_code = code
            db.add(row)
        if assigned_sales_rep_id and not row.assigned_sales_rep_id:
            row.assigned_sales_rep_id = assigned_sales_rep_id
            db.add(row)
        return row

    row = models.DebtorCustomer(
        workspace_id=workspace_id,
        customer_name=customer_name,
        customer_code=code,
        assigned_sales_rep_id=assigned_sales_rep_id,
        status="active",
    )
    db.add(row)
    db.flush()
    return row


def _column_lookup(df: pd.DataFrame) -> dict[str, str]:
    columns: dict[str, str] = {}
    for col in df.columns:
        normalized = _norm_key(col)
        if normalized:
            columns[normalized] = col
    return columns


def _find_column(columns: dict[str, str], candidates: list[str]) -> str | None:
    for key in candidates:
        normalized = _norm_key(key)
        if normalized in columns:
            return columns[normalized]
    return None


def _read_upload_data(upload: UploadFile) -> pd.DataFrame:
    filename = _clean(upload.filename)
    if not filename:
        raise HTTPException(status_code=400, detail="File name is required.")
    ext = filename.lower().split(".")[-1]
    if ext not in {"xlsx", "xls", "csv"}:
        raise HTTPException(status_code=400, detail="Only .xlsx, .xls, and .csv files are supported.")
    try:
        raw = upload.file.read()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Unable to read upload file: {exc}") from exc
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    try:
        if ext == "csv":
            return pd.read_csv(io.BytesIO(raw))
        return pd.read_excel(io.BytesIO(raw))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Unable to parse upload file: {exc}") from exc


def _serialize_transaction(item: models.DebtorTransaction) -> dict[str, Any]:
    return {
        "id": item.id,
        "txn_id": item.id,
        "customer_id": item.customer_id,
        "invoice_no": item.invoice_no,
        "invoice_date": item.invoice_date,
        "due_date": item.due_date,
        "balance_as_on_date": item.balance_as_on_date,
        "pending_from": item.pending_from,
        "original_amount": _decimal_to_float(item.original_amount),
        "outstanding_amount": _decimal_to_float(item.outstanding_amount),
        "previous_outstanding_amount": _decimal_to_float(item.previous_outstanding_amount),
        "aging_days": item.aging_days,
        "aging_bucket_id": item.aging_bucket_id,
        "source_upload_id": item.source_upload_id,
        "status": item.status,
        "change_status": item.change_status,
        "assigned_sales_rep_id": item.assigned_sales_rep_id,
        "created_at": item.created_at,
        "updated_at": item.updated_at,
    }


def _normalize_invoice_id_list(value: Any) -> list[int]:
    if not isinstance(value, list):
        return []
    invoice_ids: list[int] = []
    for item in value:
        raw_value = item
        if isinstance(item, dict):
            raw_value = (
                item.get("transaction_id")
                or item.get("txn_id")
                or item.get("invoice_id")
                or item.get("id")
            )
        try:
            invoice_id = int(raw_value or 0)
        except (TypeError, ValueError):
            continue
        if invoice_id > 0:
            invoice_ids.append(invoice_id)
    return invoice_ids


def _is_open_debtor_transaction(item: models.DebtorTransaction) -> bool:
    status_value = _clean(item.status).lower()
    if status_value in {"closed", "cancelled", "canceled", "void", "rejected"}:
        return False
    return _decimal_to_float(item.outstanding_amount) > 0


def _due_status(next_followup_date: date | None) -> str:
    if not next_followup_date:
        return "UNSCHEDULED"
    today = date.today()
    if next_followup_date < today:
        return "OVERDUE"
    if next_followup_date == today:
        return "DUE_TODAY"
    return "UPCOMING"


def _load_followup_state_map(db: Session, workspace_id: int) -> dict[int, models.DebtorCustomerFollowupState]:
    rows = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == workspace_id)
        .all()
    )
    return {row.customer_id: row for row in rows}


def _build_exclusion_evaluator(rule: models.DebtorExclusionRule, tx: models.DebtorTransaction) -> bool:
    if rule.customer_id and int(rule.customer_id) != int(tx.customer_id):
        return False
    amount = Decimal(tx.outstanding_amount or 0)
    if rule.min_amount is not None and amount < Decimal(rule.min_amount):
        return False
    if rule.max_amount is not None and amount > Decimal(rule.max_amount):
        return False
    if rule.from_invoice_date:
        if not tx.invoice_date or tx.invoice_date < rule.from_invoice_date:
            return False
    if rule.to_invoice_date:
        if not tx.invoice_date or tx.invoice_date > rule.to_invoice_date:
            return False
    return True


def _build_followup_queue(
    db: Session,
    workspace_id: int,
    include_excluded: bool = False,
    filters: dict[str, Any] | None = None,
) -> dict[str, Any]:
    latest_batch = _get_latest_accepted_batch(db, workspace_id)
    if not latest_batch:
        return {"latest_batch": None, "items": [], "excluded_items": []}

    tx_rows = (
        db.query(models.DebtorTransaction)
        .filter(models.DebtorTransaction.workspace_id == workspace_id)
        .filter(models.DebtorTransaction.source_upload_id == latest_batch.id)
        .filter(models.DebtorTransaction.status.in_(["open", "partially_collected"]))
        .filter(models.DebtorTransaction.outstanding_amount > 0)
        .all()
    )
    if not tx_rows:
        return {"latest_batch": latest_batch, "items": [], "excluded_items": []}

    customer_ids = sorted({tx.customer_id for tx in tx_rows})
    customers = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == workspace_id)
        .filter(models.DebtorCustomer.id.in_(customer_ids))
        .all()
    )
    customer_map = {row.id: row for row in customers}

    rep_ids = sorted(
        {
            rep_id
            for rep_id in [
                *[tx.assigned_sales_rep_id for tx in tx_rows],
                *[customer.assigned_sales_rep_id for customer in customers],
            ]
            if rep_id
        }
    )
    reps = (
        db.query(models.DebtorSalesRep)
        .filter(models.DebtorSalesRep.workspace_id == workspace_id)
        .filter(models.DebtorSalesRep.id.in_(rep_ids))
        .all()
        if rep_ids
        else []
    )
    rep_map = {row.id: row for row in reps}

    bucket_ids = sorted({tx.aging_bucket_id for tx in tx_rows if tx.aging_bucket_id})
    buckets = (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == workspace_id)
        .filter(models.DebtorAgingBucket.id.in_(bucket_ids))
        .all()
        if bucket_ids
        else []
    )
    bucket_map = {row.id: row for row in buckets}
    category_map = {
        row.id: row
        for row in db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == workspace_id)
        .all()
    }
    state_map = _load_followup_state_map(db, workspace_id)
    rules = (
        db.query(models.DebtorExclusionRule)
        .filter(models.DebtorExclusionRule.workspace_id == workspace_id)
        .filter(models.DebtorExclusionRule.is_active.is_(True))
        .all()
    )

    grouped: dict[int, dict[str, Any]] = {}
    excluded_grouped: dict[int, dict[str, Any]] = {}
    for tx in tx_rows:
        customer = customer_map.get(tx.customer_id)
        if not customer:
            continue
        if _clean(customer.status).lower() != "active":
            continue
        matched_rules = [rule for rule in rules if _build_exclusion_evaluator(rule, tx)]
        is_excluded = len(matched_rules) > 0

        target = excluded_grouped if is_excluded else grouped
        row = target.get(customer.id)
        if not row:
            state = state_map.get(customer.id)
            rep = rep_map.get(tx.assigned_sales_rep_id or customer.assigned_sales_rep_id)
            category = category_map.get(state.last_followup_category_id) if state else None
            row = {
                "customer_id": customer.id,
                "customer_name": customer.customer_name,
                "customer_code": customer.customer_code,
                "location": customer.location,
                "customer_type": customer.customer_type,
                "custom_tag_1": customer.custom_tag_1,
                "custom_tag_2": customer.custom_tag_2,
                "total_outstanding": Decimal("0"),
                "bill_count": 0,
                "highest_bucket_id": None,
                "highest_bucket_name": "Unbucketed",
                "highest_bucket_order": -1,
                "max_aging_days": 0,
                "assigned_sales_rep_id": rep.id if rep else None,
                "assigned_sales_rep_name": rep.name if rep else None,
                "last_followup_date": state.last_followup_date if state else None,
                "last_followup_category": category.category_name if category else None,
                "last_followup_category_id": category.id if category else None,
                "next_followup_date": state.next_followup_date if state else None,
                "due_status": _due_status(state.next_followup_date if state else None),
                "pinned_flag": bool(state.pinned_flag) if state else False,
                "escalation_flag": bool(state.escalation_flag) if state else False,
                "is_excluded": is_excluded,
                "exclusion_rule_names": [],
            }
            target[customer.id] = row

        row["total_outstanding"] = Decimal(row["total_outstanding"]) + Decimal(tx.outstanding_amount or 0)
        row["bill_count"] = int(row["bill_count"]) + 1
        row["max_aging_days"] = max(int(row["max_aging_days"]), int(tx.aging_days or 0))
        if tx.aging_bucket_id and tx.aging_bucket_id in bucket_map:
            bucket = bucket_map[tx.aging_bucket_id]
            order = int(bucket.display_order)
            if order > int(row["highest_bucket_order"]):
                row["highest_bucket_order"] = order
                row["highest_bucket_id"] = bucket.id
                row["highest_bucket_name"] = bucket.bucket_name
        if matched_rules:
            existing_rules = set(row["exclusion_rule_names"])
            for rule in matched_rules:
                if rule.rule_name not in existing_rules:
                    row["exclusion_rule_names"].append(rule.rule_name)

    def _to_list(payload: dict[int, dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for row in payload.values():
            row_copy = dict(row)
            row_copy["total_outstanding"] = _decimal_to_float(Decimal(row_copy["total_outstanding"]))
            out.append(row_copy)
        return out

    rows_main = _to_list(grouped)
    rows_excluded = _to_list(excluded_grouped)

    filters = filters or {}
    sales_rep_filter = filters.get("sales_rep_id")
    location_filter = _clean_or_none(filters.get("location"))
    customer_type_filter = _clean_or_none(filters.get("customer_type"))
    tag1_filter = _clean_or_none(filters.get("custom_tag_1"))
    tag2_filter = _clean_or_none(filters.get("custom_tag_2"))
    aging_bucket_filter = filters.get("aging_bucket_id")
    followup_category_filter = filters.get("followup_category_id")
    due_status_filter = _clean_or_none(filters.get("due_status"))

    def _matches_filter(row: dict[str, Any]) -> bool:
        if sales_rep_filter and int(row.get("assigned_sales_rep_id") or 0) != int(sales_rep_filter):
            return False
        if location_filter and _norm_customer_key(row.get("location")) != _norm_customer_key(location_filter):
            return False
        if customer_type_filter and _norm_customer_key(row.get("customer_type")) != _norm_customer_key(customer_type_filter):
            return False
        if tag1_filter and _norm_customer_key(row.get("custom_tag_1")) != _norm_customer_key(tag1_filter):
            return False
        if tag2_filter and _norm_customer_key(row.get("custom_tag_2")) != _norm_customer_key(tag2_filter):
            return False
        if aging_bucket_filter and int(row.get("highest_bucket_id") or 0) != int(aging_bucket_filter):
            return False
        if followup_category_filter and int(row.get("last_followup_category_id") or 0) != int(followup_category_filter):
            return False
        if due_status_filter and _clean(row.get("due_status")).upper() != _clean(due_status_filter).upper():
            return False
        return True

    rows_main = [row for row in rows_main if _matches_filter(row)]
    rows_excluded = [row for row in rows_excluded if _matches_filter(row)]

    rows_main.sort(
        key=lambda item: (
            0 if item.get("pinned_flag") else 1,
            -int(item.get("max_aging_days") or 0),
            -float(item.get("total_outstanding") or 0),
            _clean(item.get("customer_name")).lower(),
        )
    )
    rows_excluded.sort(
        key=lambda item: (
            0 if item.get("pinned_flag") else 1,
            -int(item.get("max_aging_days") or 0),
            -float(item.get("total_outstanding") or 0),
            _clean(item.get("customer_name")).lower(),
        )
    )

    items = rows_main + rows_excluded if include_excluded else rows_main
    return {
        "latest_batch": latest_batch,
        "items": items,
        "excluded_items": rows_excluded,
    }


def _upsert_followup_state(
    db: Session,
    workspace_id: int,
    customer_id: int,
    *,
    followup_id: int,
    followup_date: date,
    followup_category_id: int | None,
    next_followup_date: date | None,
    escalation_flag: bool,
) -> models.DebtorCustomerFollowupState:
    state = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == workspace_id)
        .filter(models.DebtorCustomerFollowupState.customer_id == customer_id)
        .first()
    )
    if not state:
        state = models.DebtorCustomerFollowupState(
            workspace_id=workspace_id,
            customer_id=customer_id,
            pinned_flag=False,
        )
    state.last_followup_id = followup_id
    state.last_followup_date = followup_date
    state.last_followup_category_id = followup_category_id
    state.next_followup_date = next_followup_date
    state.escalation_flag = escalation_flag
    db.add(state)
    db.flush()
    return state


def _default_next_followup_date(
    settings: dict[str, Any],
    category: models.DebtorFollowupCategory,
    today: date,
) -> date | None:
    category_key = _clean(category.category_key).upper()
    if category_key in CLOSING_CATEGORY_KEYS:
        return None
    if category_key == "PROMISE_TO_PAY":
        return today + timedelta(days=3)
    if category_key == "NO_RESPONSE":
        return today + timedelta(days=2)
    if category_key == "DISPUTE_RAISED":
        days = max(int(settings.get("default_dispute_next_days", 7)), 1)
        return today + timedelta(days=days)
    if category.default_next_followup_days is not None:
        return today + timedelta(days=max(int(category.default_next_followup_days), 1))
    return today + timedelta(days=2)


def _no_response_repeat_count(
    db: Session,
    workspace_id: int,
    customer_id: int,
    no_response_category_id: int,
) -> int:
    rows = (
        db.query(models.DebtorFollowupHistory)
        .filter(models.DebtorFollowupHistory.workspace_id == workspace_id)
        .filter(models.DebtorFollowupHistory.customer_id == customer_id)
        .order_by(models.DebtorFollowupHistory.followup_date_time.desc(), models.DebtorFollowupHistory.id.desc())
        .limit(10)
        .all()
    )
    count = 0
    for row in rows:
        if int(row.followup_category_id or 0) == int(no_response_category_id):
            count += 1
            continue
        break
    return count


def _csv_response(filename: str, rows: list[dict[str, Any]]) -> StreamingResponse:
    output = io.StringIO()
    if not rows:
        writer = csv.writer(output)
        writer.writerow(["message"])
        writer.writerow(["No records"])
    else:
        headers = list(rows[0].keys())
        writer = csv.DictWriter(output, fieldnames=headers)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    stream = io.BytesIO(output.getvalue().encode("utf-8"))
    return StreamingResponse(
        stream,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/health")
def health(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("dashboard", "view")),
):
    _ensure_default_categories(db, ctx.workspace.id)
    _ensure_default_aging_buckets(db, ctx.workspace.id)
    db.commit()
    return {"status": "ok", "module": "debtors_followup"}


@router.get("/dashboard")
def dashboard(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("dashboard", "view")),
):
    queue_data = _build_followup_queue(db, ctx.workspace.id, include_excluded=True)
    items = queue_data["items"]
    excluded_items = queue_data["excluded_items"]
    total_outstanding = sum(float(item["total_outstanding"]) for item in items if not item.get("is_excluded"))
    open_customers = len([item for item in items if not item.get("is_excluded")])
    overdue = len([item for item in items if item.get("due_status") == "OVERDUE" and not item.get("is_excluded")])
    due_today = len([item for item in items if item.get("due_status") == "DUE_TODAY" and not item.get("is_excluded")])
    promises = (
        db.query(models.DebtorFollowupHistory.id)
        .join(models.DebtorFollowupCategory, models.DebtorFollowupCategory.id == models.DebtorFollowupHistory.followup_category_id)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(func.upper(models.DebtorFollowupCategory.category_key) == "PROMISE_TO_PAY")
        .count()
    )
    disputes = (
        db.query(models.DebtorFollowupHistory.id)
        .join(models.DebtorFollowupCategory, models.DebtorFollowupCategory.id == models.DebtorFollowupHistory.followup_category_id)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(func.upper(models.DebtorFollowupCategory.category_key) == "DISPUTE_RAISED")
        .count()
    )
    return {
        "cards": {
            "total_outstanding": round(total_outstanding, 2),
            "open_customers": open_customers,
            "overdue_followups": overdue,
            "due_today": due_today,
            "promises_to_pay": promises,
            "disputes": disputes,
            "excluded_items": len(excluded_items),
        },
        "latest_upload_batch_id": queue_data["latest_batch"].id if queue_data["latest_batch"] else None,
        "queue_preview": items[:20],
    }


@router.get("/sales-reps")
def list_sales_reps(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("sales_rep_mapping", "view")),
):
    query = db.query(models.DebtorSalesRep).filter(models.DebtorSalesRep.workspace_id == ctx.workspace.id)
    if status_filter:
        query = query.filter(models.DebtorSalesRep.status == _clean(status_filter).lower())
    rows = query.order_by(models.DebtorSalesRep.name.asc(), models.DebtorSalesRep.id.asc()).all()
    return [_serialize_sales_rep(row) for row in rows]


@router.post("/sales-reps")
def create_sales_rep(
    payload: SalesRepCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("sales_rep_mapping", "create")),
):
    name = _sales_rep_name(payload, required=True)
    email = _validate_optional_email(payload.email)
    mobile = _sales_rep_mobile(payload)
    employee_code = _clean_or_none(payload.employee_code)
    _ensure_unique_sales_rep_fields(db, ctx.workspace.id, email=email, employee_code=employee_code)
    item = models.DebtorSalesRep(
        workspace_id=ctx.workspace.id,
        name=name,
        email=email,
        mobile=mobile,
        employee_code=employee_code,
        location=_sales_rep_location(payload),
        designation=_clean_or_none(payload.designation),
        notes=_clean_or_none(payload.notes),
        status=_clean(payload.status).lower(),
    )
    db.add(item)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Sales representative already exists for this workspace.")
    db.refresh(item)
    return _serialize_sales_rep(item)


@router.get("/sales-reps/{sales_rep_id}")
def get_sales_rep(
    sales_rep_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("sales_rep_mapping", "view")),
):
    row = (
        db.query(models.DebtorSalesRep)
        .filter(models.DebtorSalesRep.workspace_id == ctx.workspace.id)
        .filter(models.DebtorSalesRep.id == sales_rep_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Sales representative not found.")
    return _serialize_sales_rep(row)


@router.patch("/sales-reps/{sales_rep_id}")
def update_sales_rep(
    sales_rep_id: int,
    payload: SalesRepUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("sales_rep_mapping", "edit")),
):
    row = (
        db.query(models.DebtorSalesRep)
        .filter(models.DebtorSalesRep.workspace_id == ctx.workspace.id)
        .filter(models.DebtorSalesRep.id == sales_rep_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Sales representative not found.")
    data = payload.model_dump(exclude_unset=True)
    next_name = _sales_rep_name(payload, required=False)
    if "name" in data or "rep_name" in data:
        if not next_name:
            raise HTTPException(status_code=422, detail="Sales Rep Name is required.")
        row.name = next_name
    if "email" in data:
        row.email = _validate_optional_email(data["email"])
    if "mobile" in data or "phone" in data:
        row.mobile = _sales_rep_mobile(payload)
    if "employee_code" in data:
        row.employee_code = _clean_or_none(data["employee_code"])
    if "location" in data or "branch" in data:
        row.location = _sales_rep_location(payload)
    if "designation" in data:
        row.designation = _clean_or_none(data["designation"])
    if "notes" in data:
        row.notes = _clean_or_none(data["notes"])
    if "status" in data:
        row.status = _clean(data["status"]).lower()
    _ensure_unique_sales_rep_fields(db, ctx.workspace.id, email=row.email, employee_code=row.employee_code, exclude_id=row.id)
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Sales representative already exists for this workspace.")
    db.refresh(row)
    return _serialize_sales_rep(row)


@router.delete("/sales-reps/{sales_rep_id}")
def delete_sales_rep(
    sales_rep_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("sales_rep_mapping", "delete")),
):
    row = (
        db.query(models.DebtorSalesRep)
        .filter(models.DebtorSalesRep.workspace_id == ctx.workspace.id)
        .filter(models.DebtorSalesRep.id == sales_rep_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Sales representative not found.")
    in_use = (
        db.query(models.DebtorCustomer.id)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.assigned_sales_rep_id == row.id)
        .first()
    )
    if in_use:
        row.status = "inactive"
        db.add(row)
    else:
        db.delete(row)
    db.commit()
    return {"detail": "Sales representative deleted."}


@router.get("/customers")
def list_customers(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("debtors_master", "view")),
):
    query = db.query(models.DebtorCustomer).filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
    if status_filter:
        query = query.filter(models.DebtorCustomer.status == _clean(status_filter).lower())
    rows = query.order_by(models.DebtorCustomer.customer_name.asc(), models.DebtorCustomer.id.asc()).all()
    return [_serialize_customer(row) for row in rows]


@router.post("/customers")
def create_customer(
    payload: CustomerCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("debtors_master", "create")),
):
    customer_name = _customer_name(payload, required=True)
    customer_code = _clean_or_none(payload.customer_code)
    _ensure_unique_customer_code(db, ctx.workspace.id, customer_code)
    _ensure_sales_rep_in_workspace(db, ctx.workspace.id, payload.assigned_sales_rep_id)
    item = models.DebtorCustomer(
        workspace_id=ctx.workspace.id,
        customer_name=customer_name,
        customer_code=customer_code,
        legal_name=_clean_or_none(payload.legal_name),
        gstin=_validate_optional_gstin(payload.gstin),
        pan=_validate_optional_pan(payload.pan),
        location=_customer_location(payload),
        customer_type=_clean_or_none(payload.customer_type),
        custom_tag_1=_clean_or_none(payload.custom_tag_1),
        custom_tag_2=_clean_or_none(payload.custom_tag_2),
        tags=_clean_tags(payload.tags),
        primary_contact_name=_customer_contact_name(payload),
        primary_mobile=_customer_phone(payload),
        primary_email=_customer_email(payload),
        alternate_phone=_validate_optional_phone(payload.alternate_phone),
        alternate_contact_details=_clean_or_none(payload.alternate_contact_details),
        address=_clean_or_none(payload.address),
        city=_clean_or_none(payload.city),
        state=_clean_or_none(payload.state),
        pincode=_validate_optional_pincode(payload.pincode),
        assigned_sales_rep_id=payload.assigned_sales_rep_id,
        credit_limit=_optional_decimal(payload.credit_limit, "Credit limit"),
        payment_terms=_clean_or_none(payload.payment_terms),
        opening_outstanding=_optional_decimal(payload.opening_outstanding, "Opening outstanding"),
        notes=_clean_or_none(payload.notes),
        status=_clean(payload.status).lower(),
    )
    db.add(item)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Debtor/customer already exists for this workspace.")
    db.refresh(item)
    return _serialize_customer(item)


@router.get("/customers/{customer_id}")
def get_customer(
    customer_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(
        _require_access(
            "followup_execution",
            "view",
            extra_entities=["debtors_master"],
            denied_entity="followup_execution",
        )
    ),
):
    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Customer not found.")
    return _serialize_customer(row)


@router.patch("/customers/{customer_id}")
def update_customer(
    customer_id: int,
    payload: CustomerUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("debtors_master", "edit")),
):
    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Customer not found.")
    data = payload.model_dump(exclude_unset=True)
    next_name = _customer_name(payload, required=False)
    if "customer_name" in data or "debtor_name" in data or "name" in data:
        if not next_name:
            raise HTTPException(status_code=422, detail="Customer/Debtor Name is required.")
        row.customer_name = next_name
    if "customer_code" in data:
        row.customer_code = _clean_or_none(data["customer_code"])
    if "legal_name" in data:
        row.legal_name = _clean_or_none(data["legal_name"])
    if "gstin" in data:
        row.gstin = _validate_optional_gstin(data["gstin"])
    if "pan" in data:
        row.pan = _validate_optional_pan(data["pan"])
    if "location" in data or "branch" in data:
        row.location = _customer_location(payload)
    if "customer_type" in data:
        row.customer_type = _clean_or_none(data["customer_type"])
    if "custom_tag_1" in data:
        row.custom_tag_1 = _clean_or_none(data["custom_tag_1"])
    if "custom_tag_2" in data:
        row.custom_tag_2 = _clean_or_none(data["custom_tag_2"])
    if "tags" in data:
        row.tags = _clean_tags(data["tags"])
    if "primary_contact_name" in data or "contact_person" in data:
        row.primary_contact_name = _customer_contact_name(payload)
    if "primary_mobile" in data or "phone" in data:
        row.primary_mobile = _customer_phone(payload)
    if "primary_email" in data or "email" in data:
        row.primary_email = _customer_email(payload)
    if "alternate_phone" in data:
        row.alternate_phone = _validate_optional_phone(data["alternate_phone"])
    if "alternate_contact_details" in data:
        row.alternate_contact_details = _clean_or_none(data["alternate_contact_details"])
    if "address" in data:
        row.address = _clean_or_none(data["address"])
    if "city" in data:
        row.city = _clean_or_none(data["city"])
    if "state" in data:
        row.state = _clean_or_none(data["state"])
    if "pincode" in data:
        row.pincode = _validate_optional_pincode(data["pincode"])
    if "assigned_sales_rep_id" in data:
        _ensure_sales_rep_in_workspace(db, ctx.workspace.id, payload.assigned_sales_rep_id)
        row.assigned_sales_rep_id = payload.assigned_sales_rep_id
    if "credit_limit" in data:
        row.credit_limit = _optional_decimal(data["credit_limit"], "Credit limit")
    if "payment_terms" in data:
        row.payment_terms = _clean_or_none(data["payment_terms"])
    if "opening_outstanding" in data:
        row.opening_outstanding = _optional_decimal(data["opening_outstanding"], "Opening outstanding")
    if "notes" in data:
        row.notes = _clean_or_none(data["notes"])
    if "status" in data:
        row.status = _clean(data["status"]).lower()
    _ensure_unique_customer_code(db, ctx.workspace.id, row.customer_code, exclude_id=row.id)
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Debtor/customer already exists for this workspace.")
    db.refresh(row)
    return _serialize_customer(row)


@router.patch("/customers/{customer_id}/contact")
def update_customer_contact(
    customer_id: int,
    payload: CustomerContactUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_execution", "edit")),
):
    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Customer not found.")
    data = payload.model_dump(exclude_unset=True)
    if "primary_contact_name" in data:
        row.primary_contact_name = _clean_or_none(data.get("primary_contact_name"))
    if "primary_mobile" in data:
        row.primary_mobile = _validate_optional_phone(data.get("primary_mobile"))
    if "primary_email" in data:
        row.primary_email = _validate_optional_email(data.get("primary_email"))
    if "alternate_contact_details" in data:
        row.alternate_contact_details = _clean_or_none(data.get("alternate_contact_details"))
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_customer(row)


@router.delete("/customers/{customer_id}")
def delete_customer(
    customer_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("debtors_master", "delete")),
):
    row = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Customer not found.")
    in_use = (
        db.query(models.DebtorTransaction.id)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.customer_id == row.id)
        .first()
    )
    if in_use:
        row.status = "inactive"
        db.add(row)
    else:
        db.delete(row)
    db.commit()
    return {"detail": "Customer deleted."}


@router.get("/categories")
def list_categories(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(
        _require_access(
            "followup_execution",
            "view",
            extra_entities=["settings"],
            denied_entity="followup_execution",
        )
    ),
):
    _ensure_default_categories(db, ctx.workspace.id)
    db.commit()
    rows = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorFollowupCategory.category_name.asc(), models.DebtorFollowupCategory.id.asc())
        .all()
    )
    return [_serialize_category(row) for row in rows]


@router.post("/categories")
def create_category(
    payload: FollowupCategoryCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "create")),
):
    item = models.DebtorFollowupCategory(
        workspace_id=ctx.workspace.id,
        category_key=_clean(payload.category_key).upper(),
        category_name=_clean(payload.category_name),
        description=_clean_or_none(payload.description),
        default_next_followup_days=payload.default_next_followup_days,
        escalation_flag=bool(payload.escalation_flag),
        color_code=_clean_or_none(payload.color_code),
        status=_clean(payload.status).lower(),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize_category(item)


@router.patch("/categories/{category_id}")
def update_category(
    category_id: int,
    payload: FollowupCategoryUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "edit")),
):
    row = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupCategory.id == category_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Category not found.")
    data = payload.model_dump(exclude_unset=True)
    if "category_name" in data:
        row.category_name = _clean(data["category_name"])
    if "description" in data:
        row.description = _clean_or_none(data["description"])
    if "default_next_followup_days" in data:
        row.default_next_followup_days = data["default_next_followup_days"]
    if "escalation_flag" in data:
        row.escalation_flag = bool(data["escalation_flag"])
    if "color_code" in data:
        row.color_code = _clean_or_none(data["color_code"])
    if "status" in data:
        row.status = _clean(data["status"]).lower()
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_category(row)


@router.delete("/categories/{category_id}")
def delete_category(
    category_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "delete")),
):
    row = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupCategory.id == category_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Category not found.")
    in_use = (
        db.query(models.DebtorFollowupHistory.id)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupHistory.followup_category_id == row.id)
        .first()
    )
    if in_use:
        row.status = "inactive"
        db.add(row)
    else:
        db.delete(row)
    db.commit()
    return {"detail": "Category deleted."}


@router.get("/aging-buckets")
def list_aging_buckets(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(
        _require_access(
            "followup_execution",
            "view",
            extra_entities=["settings"],
            denied_entity="followup_execution",
        )
    ),
):
    _ensure_default_aging_buckets(db, ctx.workspace.id)
    db.commit()
    rows = _load_buckets(db, ctx.workspace.id)
    return [_serialize_bucket(row) for row in rows]


@router.post("/aging-buckets")
def create_aging_bucket(
    payload: AgingBucketCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "create")),
):
    existing = _load_buckets(db, ctx.workspace.id)
    candidate_rows = [{"min_days": row.min_days, "max_days": row.max_days} for row in existing]
    candidate_rows.append({"min_days": payload.min_days, "max_days": payload.max_days})
    _validate_aging_bucket_ranges(candidate_rows)

    item = models.DebtorAgingBucket(
        workspace_id=ctx.workspace.id,
        bucket_name=_clean(payload.bucket_name),
        min_days=payload.min_days,
        max_days=payload.max_days,
        display_order=payload.display_order,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize_bucket(item)


@router.patch("/aging-buckets/{bucket_id}")
def update_aging_bucket(
    bucket_id: int,
    payload: AgingBucketUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "edit")),
):
    row = (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == ctx.workspace.id)
        .filter(models.DebtorAgingBucket.id == bucket_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Aging bucket not found.")
    data = payload.model_dump(exclude_unset=True)

    min_days = data.get("min_days", row.min_days)
    max_days = data.get("max_days", row.max_days)
    candidate_rows = []
    others = (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == ctx.workspace.id)
        .filter(models.DebtorAgingBucket.id != row.id)
        .all()
    )
    for item in others:
        candidate_rows.append({"min_days": item.min_days, "max_days": item.max_days})
    candidate_rows.append({"min_days": min_days, "max_days": max_days})
    _validate_aging_bucket_ranges(candidate_rows)

    if "bucket_name" in data:
        row.bucket_name = _clean(data["bucket_name"])
    row.min_days = int(min_days)
    row.max_days = int(max_days) if max_days is not None else None
    if "display_order" in data:
        row.display_order = int(data["display_order"])
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_bucket(row)


@router.delete("/aging-buckets/{bucket_id}")
def delete_aging_bucket(
    bucket_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "delete")),
):
    row = (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == ctx.workspace.id)
        .filter(models.DebtorAgingBucket.id == bucket_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Aging bucket not found.")
    in_use = (
        db.query(models.DebtorTransaction.id)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.aging_bucket_id == row.id)
        .first()
    )
    if in_use:
        raise HTTPException(status_code=400, detail="Aging bucket is in use and cannot be deleted.")
    db.delete(row)
    db.commit()
    return {"detail": "Aging bucket deleted."}


@router.get("/holidays")
def list_holidays(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "view")),
):
    rows = (
        db.query(models.DebtorHoliday)
        .filter(models.DebtorHoliday.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorHoliday.holiday_date.asc(), models.DebtorHoliday.id.asc())
        .all()
    )
    return [_serialize_holiday(row) for row in rows]


@router.post("/holidays")
def create_holiday(
    payload: HolidayCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "create")),
):
    item = models.DebtorHoliday(
        workspace_id=ctx.workspace.id,
        holiday_date=payload.holiday_date,
        holiday_name=_clean(payload.holiday_name),
        description=_clean_or_none(payload.description),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize_holiday(item)


@router.patch("/holidays/{holiday_id}")
def update_holiday(
    holiday_id: int,
    payload: HolidayUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "edit")),
):
    row = (
        db.query(models.DebtorHoliday)
        .filter(models.DebtorHoliday.workspace_id == ctx.workspace.id)
        .filter(models.DebtorHoliday.id == holiday_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Holiday not found.")
    data = payload.model_dump(exclude_unset=True)
    if "holiday_date" in data:
        row.holiday_date = data["holiday_date"]
    if "holiday_name" in data:
        row.holiday_name = _clean(data["holiday_name"])
    if "description" in data:
        row.description = _clean_or_none(data["description"])
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_holiday(row)


@router.delete("/holidays/{holiday_id}")
def delete_holiday(
    holiday_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "delete")),
):
    row = (
        db.query(models.DebtorHoliday)
        .filter(models.DebtorHoliday.workspace_id == ctx.workspace.id)
        .filter(models.DebtorHoliday.id == holiday_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Holiday not found.")
    db.delete(row)
    db.commit()
    return {"detail": "Holiday deleted."}


@router.get("/exclusion-rules")
def list_exclusion_rules(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("exclusion_rules", "view")),
):
    rows = (
        db.query(models.DebtorExclusionRule)
        .filter(models.DebtorExclusionRule.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorExclusionRule.id.desc())
        .all()
    )
    return [_serialize_exclusion_rule(row) for row in rows]


@router.post("/exclusion-rules")
def create_exclusion_rule(
    payload: ExclusionRuleCreate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("exclusion_rules", "create")),
):
    _get_customer_in_workspace(db, ctx.workspace.id, payload.customer_id)
    item = models.DebtorExclusionRule(
        workspace_id=ctx.workspace.id,
        rule_name=_clean(payload.rule_name),
        customer_id=payload.customer_id,
        min_amount=payload.min_amount,
        max_amount=payload.max_amount,
        from_invoice_date=payload.from_invoice_date,
        to_invoice_date=payload.to_invoice_date,
        reason=_clean_or_none(payload.reason),
        is_active=bool(payload.is_active),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize_exclusion_rule(item)


@router.patch("/exclusion-rules/{rule_id}")
def update_exclusion_rule(
    rule_id: int,
    payload: ExclusionRuleUpdate,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("exclusion_rules", "edit")),
):
    row = (
        db.query(models.DebtorExclusionRule)
        .filter(models.DebtorExclusionRule.workspace_id == ctx.workspace.id)
        .filter(models.DebtorExclusionRule.id == rule_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Exclusion rule not found.")
    data = payload.model_dump(exclude_unset=True)
    if "customer_id" in data:
        _get_customer_in_workspace(db, ctx.workspace.id, data.get("customer_id"))
    for key, value in data.items():
        if key in {"rule_name", "reason"}:
            setattr(row, key, _clean_or_none(value))
        else:
            setattr(row, key, value)
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_exclusion_rule(row)


@router.delete("/exclusion-rules/{rule_id}")
def delete_exclusion_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("exclusion_rules", "delete")),
):
    row = (
        db.query(models.DebtorExclusionRule)
        .filter(models.DebtorExclusionRule.workspace_id == ctx.workspace.id)
        .filter(models.DebtorExclusionRule.id == rule_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Exclusion rule not found.")
    db.delete(row)
    db.commit()
    return {"detail": "Exclusion rule deleted."}


@router.post("/uploads")
def upload_transactions(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "create")),
):
    _ensure_default_aging_buckets(db, ctx.workspace.id)
    settings = _get_settings(db, ctx.workspace.id)
    buckets = _load_buckets(db, ctx.workspace.id)

    frame = _read_upload_data(file)
    columns = _column_lookup(frame)

    customer_name_col = _find_column(columns, ["customer_name", "customer", "party_name", "customername", "name"])
    customer_code_col = _find_column(columns, ["customer_code", "party_code", "code", "customercode"])
    invoice_no_col = _find_column(columns, ["invoice_no", "invoice_number", "invoice", "bill_no", "bill_number"])
    invoice_date_col = _find_column(columns, ["invoice_date", "bill_date"])
    invoice_amount_col = _find_column(columns, ["invoice_amount", "bill_amount", "amount", "original_amount"])
    outstanding_col = _find_column(columns, ["outstanding_amount", "outstanding", "pending_amount", "balance"])
    due_date_col = _find_column(columns, ["due_date"])
    sales_rep_col = _find_column(columns, ["sales_rep_id", "salesrep_id", "rep_id"])
    balance_as_on_col = _find_column(columns, ["balance_as_on_date", "as_on_date", "balance_date"])
    pending_from_col = _find_column(columns, ["pending_from", "pending_since"])

    if not customer_name_col:
        raise HTTPException(status_code=422, detail="customer_name column is required.")
    if not outstanding_col:
        raise HTTPException(status_code=422, detail="outstanding_amount column is required.")

    has_invoice_data = False
    if invoice_no_col:
        for value in frame[invoice_no_col].tolist():
            if _clean(value):
                has_invoice_data = True
                break
    upload_type = "bill_wise" if has_invoice_data else "balance_wise"

    if upload_type == "bill_wise":
        required_checks = {
            "invoice_no": invoice_no_col,
            "invoice_date": invoice_date_col,
            "invoice_amount": invoice_amount_col,
        }
    else:
        required_checks = {
            "balance_as_on_date": balance_as_on_col,
            "pending_from": pending_from_col,
        }
    for field_name, col_name in required_checks.items():
        if not col_name:
            raise HTTPException(status_code=422, detail=f"{field_name} column is required for {upload_type}.")

    batch = models.DebtorUploadBatch(
        workspace_id=ctx.workspace.id,
        upload_date=_now_utc(),
        uploaded_by=ctx.user.id,
        file_name=_clean(file.filename),
        upload_type=upload_type,
        status="pending_review",
    )
    db.add(batch)
    db.flush()

    previous_map = _load_previous_key_map(db, ctx.workspace.id, upload_type)
    current_keys: set[str] = set()
    errors: list[dict[str, Any]] = []
    preview_rows: list[dict[str, Any]] = []
    new_entries_count = 0
    value_changed_count = 0
    existing_count = 0
    accepted_rows_count = 0

    for index, row in frame.iterrows():
        row_number = index + 2
        customer_name = _clean(row.get(customer_name_col))
        customer_code = _clean_or_none(row.get(customer_code_col)) if customer_code_col else None
        invoice_no = _clean_or_none(row.get(invoice_no_col)) if invoice_no_col else None
        invoice_date = _to_date(row.get(invoice_date_col)) if invoice_date_col else None
        due_date = _to_date(row.get(due_date_col)) if due_date_col else None
        balance_as_on_date = _to_date(row.get(balance_as_on_col)) if balance_as_on_col else None
        pending_from = _to_date(row.get(pending_from_col)) if pending_from_col else None
        sales_rep_id = None
        if sales_rep_col and _clean(row.get(sales_rep_col)):
            try:
                sales_rep_id = int(row.get(sales_rep_col))
            except (TypeError, ValueError):
                errors.append({"row_number": row_number, "message": "sales_rep_id must be numeric."})
                continue
            try:
                _ensure_sales_rep_in_workspace(db, ctx.workspace.id, sales_rep_id)
            except HTTPException as exc:
                errors.append({"row_number": row_number, "message": exc.detail})
                continue
        if not customer_name:
            errors.append({"row_number": row_number, "message": "customer_name is required."})
            continue
        if upload_type == "bill_wise" and not invoice_no:
            errors.append({"row_number": row_number, "message": "invoice_no is required for bill-wise uploads."})
            continue
        if upload_type == "bill_wise" and not invoice_date:
            errors.append({"row_number": row_number, "message": "invoice_date is invalid or missing."})
            continue
        if upload_type == "balance_wise" and not balance_as_on_date:
            errors.append({"row_number": row_number, "message": "balance_as_on_date is invalid or missing."})
            continue
        if upload_type == "balance_wise" and not pending_from:
            errors.append({"row_number": row_number, "message": "pending_from is invalid or missing."})
            continue

        try:
            outstanding_amount = _to_decimal(row.get(outstanding_col), "outstanding_amount")
        except HTTPException as exc:
            errors.append({"row_number": row_number, "message": exc.detail})
            continue
        if upload_type == "bill_wise":
            try:
                original_amount = _to_decimal(row.get(invoice_amount_col), "invoice_amount")
            except HTTPException as exc:
                errors.append({"row_number": row_number, "message": exc.detail})
                continue
        else:
            original_amount = outstanding_amount

        customer = _get_or_create_customer(
            db,
            ctx.workspace.id,
            customer_name=customer_name,
            customer_code=customer_code,
            assigned_sales_rep_id=sales_rep_id,
        )
        key = _build_transaction_key(upload_type, customer_name, invoice_no)
        current_keys.add(key)

        previous = previous_map.get(key)
        change_status = "existing"
        previous_outstanding = None
        if not previous:
            change_status = "new"
            new_entries_count += 1
        else:
            previous_outstanding = Decimal(previous["outstanding_amount"])
            if previous_outstanding != outstanding_amount:
                change_status = "value_changed"
                value_changed_count += 1
            else:
                existing_count += 1

        aging_days = _calc_aging_days(
            settings=settings,
            invoice_date=invoice_date,
            due_date=due_date,
            balance_as_on_date=balance_as_on_date,
            pending_from=pending_from,
        )
        bucket = _resolve_bucket(aging_days, buckets)
        tx = models.DebtorTransaction(
            workspace_id=ctx.workspace.id,
            customer_id=customer.id,
            invoice_no=invoice_no,
            invoice_date=invoice_date,
            due_date=due_date,
            balance_as_on_date=balance_as_on_date,
            pending_from=pending_from,
            original_amount=original_amount,
            outstanding_amount=outstanding_amount,
            previous_outstanding_amount=previous_outstanding,
            aging_days=aging_days,
            aging_bucket_id=bucket.id if bucket else None,
            source_upload_id=batch.id,
            status="open" if outstanding_amount > 0 else "closed",
            change_status=change_status,
            assigned_sales_rep_id=sales_rep_id or customer.assigned_sales_rep_id,
        )
        db.add(tx)
        accepted_rows_count += 1
        if len(preview_rows) < 1000:
            preview_rows.append(
                {
                    "row_number": row_number,
                    "customer_name": customer_name,
                    "customer_code": customer_code,
                    "invoice_no": invoice_no,
                    "outstanding_amount": _decimal_to_float(outstanding_amount),
                    "status": change_status,
                }
            )

    closed_keys = sorted(set(previous_map.keys()) - current_keys)
    closed_entries_count = len(closed_keys)
    closed_preview_rows: list[dict[str, Any]] = []
    for key in closed_keys:
        previous = previous_map.get(key)
        if not previous:
            continue
        tx = models.DebtorTransaction(
            workspace_id=ctx.workspace.id,
            customer_id=int(previous["customer_id"]),
            invoice_no=previous.get("invoice_no"),
            invoice_date=previous.get("invoice_date"),
            due_date=previous.get("due_date"),
            balance_as_on_date=previous.get("balance_as_on_date"),
            pending_from=previous.get("pending_from"),
            original_amount=Decimal(previous.get("original_amount") or 0),
            outstanding_amount=Decimal("0"),
            previous_outstanding_amount=Decimal(previous.get("outstanding_amount") or 0),
            aging_days=int(previous.get("aging_days") or 0),
            aging_bucket_id=previous.get("aging_bucket_id"),
            source_upload_id=batch.id,
            status="closed",
            change_status="closed",
            assigned_sales_rep_id=previous.get("assigned_sales_rep_id"),
        )
        db.add(tx)
        if len(closed_preview_rows) < 500:
            closed_preview_rows.append(
                {
                    "customer_name": previous.get("customer_name"),
                    "invoice_no": previous.get("invoice_no"),
                    "previous_outstanding_amount": _decimal_to_float(Decimal(previous.get("outstanding_amount") or 0)),
                    "status": "closed",
                }
            )

    batch.total_records = accepted_rows_count
    batch.new_entries_count = new_entries_count
    batch.closed_entries_count = closed_entries_count
    batch.value_changed_count = value_changed_count
    batch.preview_payload = {
        "rows": preview_rows,
        "closed_rows": closed_preview_rows,
        "errors": errors,
        "existing_count": existing_count,
    }
    db.add(batch)
    db.commit()
    db.refresh(batch)

    return {
        "batch": _serialize_upload_batch(batch),
        "summary": {
            "upload_type": upload_type,
            "total_rows_in_file": int(frame.shape[0]),
            "accepted_rows": accepted_rows_count,
            "error_rows": len(errors),
            "new_entries_count": new_entries_count,
            "closed_entries_count": closed_entries_count,
            "value_changed_count": value_changed_count,
            "existing_count": existing_count,
        },
    }


@router.get("/uploads")
def list_uploads(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "view")),
):
    rows = (
        db.query(models.DebtorUploadBatch)
        .filter(models.DebtorUploadBatch.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorUploadBatch.upload_date.desc(), models.DebtorUploadBatch.id.desc())
        .all()
    )
    return [_serialize_upload_batch(row) for row in rows]


@router.get("/uploads/{batch_id}")
def get_upload(
    batch_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "view")),
):
    row = (
        db.query(models.DebtorUploadBatch)
        .filter(models.DebtorUploadBatch.workspace_id == ctx.workspace.id)
        .filter(models.DebtorUploadBatch.id == batch_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Upload batch not found.")
    return _serialize_upload_batch(row)


@router.post("/uploads/{batch_id}/accept")
def accept_upload(
    batch_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "approve")),
):
    row = (
        db.query(models.DebtorUploadBatch)
        .filter(models.DebtorUploadBatch.workspace_id == ctx.workspace.id)
        .filter(models.DebtorUploadBatch.id == batch_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Upload batch not found.")
    status_key = _clean(row.status).lower().replace(" ", "_").replace("-", "_")
    if status_key == "accepted":
        batch_payload = _serialize_upload_batch(row)
        return {"success": True, "message": "Upload already accepted.", "detail": "Upload already accepted.", "data": batch_payload, "batch": batch_payload}
    if status_key == "rejected":
        raise HTTPException(status_code=400, detail="Rejected upload cannot be accepted.")
    row.status = "accepted"
    db.add(row)
    db.commit()
    db.refresh(row)
    batch_payload = _serialize_upload_batch(row)
    return {"success": True, "message": "Upload accepted.", "detail": "Upload accepted.", "data": batch_payload, "batch": batch_payload}


@router.post("/uploads/{batch_id}/reject")
def reject_upload(
    batch_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "reject")),
):
    row = (
        db.query(models.DebtorUploadBatch)
        .filter(models.DebtorUploadBatch.workspace_id == ctx.workspace.id)
        .filter(models.DebtorUploadBatch.id == batch_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Upload batch not found.")
    status_key = _clean(row.status).lower().replace(" ", "_").replace("-", "_")
    if status_key == "accepted":
        raise HTTPException(status_code=400, detail="Accepted upload cannot be rejected.")
    if status_key == "rejected":
        batch_payload = _serialize_upload_batch(row)
        return {"success": True, "message": "Upload already rejected.", "detail": "Upload already rejected.", "data": batch_payload, "batch": batch_payload}
    db.query(models.DebtorTransaction).filter(
        models.DebtorTransaction.workspace_id == ctx.workspace.id,
        models.DebtorTransaction.source_upload_id == row.id,
    ).delete(synchronize_session=False)
    row.status = "rejected"
    db.add(row)
    db.commit()
    db.refresh(row)
    batch_payload = _serialize_upload_batch(row)
    return {"success": True, "message": "Upload rejected.", "detail": "Upload rejected.", "data": batch_payload, "batch": batch_payload}


@router.get("/transactions")
def list_transactions(
    upload_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "view")),
):
    if upload_id:
        batch = (
            db.query(models.DebtorUploadBatch)
            .filter(models.DebtorUploadBatch.workspace_id == ctx.workspace.id)
            .filter(models.DebtorUploadBatch.id == upload_id)
            .first()
        )
        if not batch:
            raise HTTPException(status_code=404, detail="Upload batch not found.")
        if batch.status != "accepted":
            return []
    else:
        batch = _get_latest_accepted_batch(db, ctx.workspace.id)
        if not batch:
            return []
    rows = (
        db.query(models.DebtorTransaction)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.source_upload_id == batch.id)
        .order_by(models.DebtorTransaction.id.asc())
        .all()
    )
    return [_serialize_transaction(row) for row in rows]


@router.get("/transactions/{transaction_id}")
def get_transaction(
    transaction_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("data_upload", "view")),
):
    row = (
        db.query(models.DebtorTransaction)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.id == transaction_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return _serialize_transaction(row)


@router.get("/followup-queue")
def followup_queue(
    include_excluded: bool = Query(default=False),
    sales_rep_id: int | None = Query(default=None),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    aging_bucket_id: int | None = Query(default=None),
    followup_category_id: int | None = Query(default=None),
    due_status: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(
        _require_access(
            "followup_execution",
            "view",
            extra_entities=["followup_queue"],
            denied_entity="followup_execution",
        )
    ),
):
    data = _build_followup_queue(
        db,
        ctx.workspace.id,
        include_excluded=include_excluded,
        filters={
            "sales_rep_id": sales_rep_id,
            "location": location,
            "customer_type": customer_type,
            "custom_tag_1": custom_tag_1,
            "custom_tag_2": custom_tag_2,
            "aging_bucket_id": aging_bucket_id,
            "followup_category_id": followup_category_id,
            "due_status": due_status,
        },
    )
    return {
        "latest_batch_id": data["latest_batch"].id if data["latest_batch"] else None,
        "items": data["items"],
        "excluded_items": data["excluded_items"],
    }


@router.post("/followup-queue/pin")
def pin_customer(
    payload: PinPayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_queue", "edit")),
):
    _get_customer_in_workspace(db, ctx.workspace.id, payload.customer_id)
    state = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomerFollowupState.customer_id == payload.customer_id)
        .first()
    )
    if not state:
        state = models.DebtorCustomerFollowupState(
            workspace_id=ctx.workspace.id,
            customer_id=payload.customer_id,
            pinned_flag=True,
        )
    else:
        state.pinned_flag = True
    db.add(state)
    db.commit()
    return {"detail": "Customer pinned."}


@router.post("/followup-queue/unpin")
def unpin_customer(
    payload: PinPayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_queue", "edit")),
):
    _get_customer_in_workspace(db, ctx.workspace.id, payload.customer_id)
    state = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomerFollowupState.customer_id == payload.customer_id)
        .first()
    )
    if state:
        state.pinned_flag = False
        db.add(state)
        db.commit()
    return {"detail": "Customer unpinned."}


@router.get("/followups/{customer_id}")
def get_customer_followups(
    customer_id: int,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_execution", "view")),
):
    customer = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == customer_id)
        .first()
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found.")
    assigned_sales_rep = None
    if customer.assigned_sales_rep_id:
        assigned_sales_rep = (
            db.query(models.DebtorSalesRep)
            .filter(models.DebtorSalesRep.workspace_id == ctx.workspace.id)
            .filter(models.DebtorSalesRep.id == customer.assigned_sales_rep_id)
            .first()
        )
    tx_rows = (
        db.query(models.DebtorTransaction)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.customer_id == customer_id)
        .order_by(models.DebtorTransaction.id.asc())
        .all()
    )
    history_rows = (
        db.query(models.DebtorFollowupHistory)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupHistory.customer_id == customer_id)
        .order_by(models.DebtorFollowupHistory.followup_date_time.desc(), models.DebtorFollowupHistory.id.desc())
        .limit(200)
        .all()
    )
    state = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomerFollowupState.customer_id == customer_id)
        .first()
    )
    categories = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorFollowupCategory.category_name.asc())
        .all()
    )
    category_map = {row.id: row.category_name for row in categories}

    bucket_ids = sorted({int(row.aging_bucket_id) for row in tx_rows if row.aging_bucket_id})
    bucket_rows = (
        db.query(models.DebtorAgingBucket)
        .filter(models.DebtorAgingBucket.workspace_id == ctx.workspace.id)
        .filter(models.DebtorAgingBucket.id.in_(bucket_ids))
        .all()
        if bucket_ids
        else []
    )
    bucket_name_map = {row.id: row.bucket_name for row in bucket_rows}

    open_rows = [row for row in tx_rows if _is_open_debtor_transaction(row)]
    total_outstanding = sum(_decimal_to_float(row.outstanding_amount) for row in open_rows)
    max_aging = max([int(row.aging_days or 0) for row in open_rows], default=0)
    avg_aging = round(
        sum(int(row.aging_days or 0) for row in open_rows) / len(open_rows),
        2,
    ) if open_rows else 0
    highest_bucket_row = max(open_rows, key=lambda row: int(row.aging_days or 0), default=None)
    last_history = history_rows[0] if history_rows else None

    invoice_last_followup: dict[int, dict[str, Any]] = {}
    for row in history_rows:
        for invoice_key in _normalize_invoice_id_list(row.invoice_list):
            if invoice_key in invoice_last_followup:
                continue
            invoice_last_followup[invoice_key] = {
                "last_followup_category": category_map.get(row.followup_category_id),
                "last_followup_date": row.followup_date_time.date() if row.followup_date_time else None,
            }

    serialized_transactions: list[dict[str, Any]] = []
    for row in tx_rows:
        tx_payload = _serialize_transaction(row)
        tx_payload["aging_bucket_name"] = bucket_name_map.get(row.aging_bucket_id) if row.aging_bucket_id else None
        tx_payload["aging_bucket"] = tx_payload["aging_bucket_name"]
        tx_payload["last_followup_category"] = invoice_last_followup.get(row.id, {}).get("last_followup_category")
        tx_payload["last_followup_date"] = invoice_last_followup.get(row.id, {}).get("last_followup_date")
        serialized_transactions.append(tx_payload)

    customer_payload = _serialize_customer(customer)
    customer_payload["customer_id"] = customer.id
    customer_payload["assigned_sales_rep"] = _serialize_sales_rep(assigned_sales_rep) if assigned_sales_rep else None
    customer_payload["assigned_sales_rep_name"] = assigned_sales_rep.name if assigned_sales_rep else None
    followup_state = {
        "next_followup_date": state.next_followup_date if state else None,
        "escalation_flag": bool(state.escalation_flag) if state else False,
        "pinned_flag": bool(state.pinned_flag) if state else False,
    }
    last_category_id = state.last_followup_category_id if state else (last_history.followup_category_id if last_history else None)
    due_status = _due_status(followup_state["next_followup_date"])

    return {
        "success": True,
        "customer": customer_payload,
        "summary": {
            "total_outstanding": round(total_outstanding, 2),
            "bill_count": len(open_rows),
            "max_aging_days": max_aging,
            "average_aging_days": avg_aging,
            "max_aging": max_aging,
            "average_aging": avg_aging,
            "last_followup_date": state.last_followup_date if state else (last_history.followup_date_time.date() if last_history else None),
            "last_followup_category": category_map.get(last_category_id),
            "next_followup_date": followup_state["next_followup_date"],
            "pinned_flag": followup_state["pinned_flag"],
            "escalation_flag": followup_state["escalation_flag"],
            "highest_aging_bucket": bucket_name_map.get(highest_bucket_row.aging_bucket_id) if highest_bucket_row and highest_bucket_row.aging_bucket_id else None,
        },
        "transactions": serialized_transactions,
        "history": [
            {
                "id": row.id,
                "followup_id": row.id,
                "invoice_list": _normalize_invoice_id_list(row.invoice_list),
                "followup_date_time": row.followup_date_time,
                "followup_category_id": row.followup_category_id,
                "followup_category_name": category_map.get(row.followup_category_id),
                "followup_category": category_map.get(row.followup_category_id),
                "remark": row.remark,
                "call_start_time": row.call_start_time,
                "call_end_time": row.call_end_time,
                "call_duration_seconds": row.call_duration_seconds,
                "call_duration": row.call_duration_seconds,
                "created_by": row.created_by,
                "next_followup_date": row.next_followup_date,
                "source": row.source,
            }
            for row in history_rows
        ],
        "followup_state": followup_state,
        "queue_item": {
            "customer_id": customer.id,
            "customer_name": customer.customer_name,
            "total_outstanding": round(total_outstanding, 2),
            "bill_count": len(open_rows),
            "due_status": due_status,
            "next_followup_date": followup_state["next_followup_date"],
            "last_followup_category": category_map.get(last_category_id),
            "pinned_flag": followup_state["pinned_flag"],
            "escalation_flag": followup_state["escalation_flag"],
        },
        "categories": [_serialize_category(row) for row in categories],
    }


@router.post("/followups")
def save_followup(
    payload: FollowupSavePayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_execution", "create")),
):
    customer = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == payload.customer_id)
        .first()
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found.")
    if not _clean(payload.remark):
        raise HTTPException(status_code=422, detail="remark is required.")
    category = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupCategory.id == payload.followup_category_id)
        .first()
    )
    if not category:
        raise HTTPException(status_code=404, detail="Follow-up category not found.")

    settings = _get_settings(db, ctx.workspace.id)
    today = date.today()
    next_followup_date = payload.next_followup_date
    default_date = _default_next_followup_date(settings, category, today)
    if next_followup_date is None and default_date is not None:
        next_followup_date = default_date
    if next_followup_date is None and _clean(category.category_key).upper() not in CLOSING_CATEGORY_KEYS:
        raise HTTPException(status_code=422, detail="next_followup_date is required for non-closing categories.")

    selected_invoice_ids = sorted(set(_normalize_invoice_id_list([*payload.invoice_ids, *payload.invoice_list])))
    if not payload.apply_to_all_outstanding and not selected_invoice_ids:
        raise HTTPException(status_code=422, detail="At least one invoice must be selected when apply scope is invoice-specific.")

    tx_query = (
        db.query(models.DebtorTransaction)
        .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
        .filter(models.DebtorTransaction.customer_id == payload.customer_id)
    )
    if not payload.apply_to_all_outstanding:
        tx_query = tx_query.filter(models.DebtorTransaction.id.in_(selected_invoice_ids))
    selected_transactions = tx_query.all()
    if payload.apply_to_all_outstanding:
        selected_transactions = [row for row in selected_transactions if _is_open_debtor_transaction(row)]

    if not payload.apply_to_all_outstanding:
        matched_invoice_ids = {row.id for row in selected_transactions}
        missing = [invoice_id for invoice_id in selected_invoice_ids if invoice_id not in matched_invoice_ids]
        if missing:
            raise HTTPException(status_code=422, detail="Selected invoices are invalid for this customer.")

    call_start = _to_datetime(payload.call_start_time)
    call_end = _to_datetime(payload.call_end_time)
    duration = None
    if call_start and call_end:
        if call_end < call_start:
            raise HTTPException(status_code=422, detail="call_end_time cannot be before call_start_time.")
        duration = int((call_end - call_start).total_seconds())

    history = models.DebtorFollowupHistory(
        workspace_id=ctx.workspace.id,
        customer_id=payload.customer_id,
        invoice_list=[row.id for row in selected_transactions],
        followup_date_time=_now_utc(),
        followup_category_id=category.id,
        remark=_clean(payload.remark),
        call_start_time=call_start,
        call_end_time=call_end,
        call_duration_seconds=duration,
        created_by=ctx.user.id,
        next_followup_date=next_followup_date,
        source=payload.source,
    )
    db.add(history)
    db.flush()

    category_key = _clean(category.category_key).upper()
    if category_key in CLOSING_CATEGORY_KEYS:
        for tx in selected_transactions:
            tx.status = "closed"
            tx.outstanding_amount = Decimal("0")
            db.add(tx)

    escalation = bool(category.escalation_flag)
    if category_key == "NO_RESPONSE":
        count = _no_response_repeat_count(db, ctx.workspace.id, payload.customer_id, category.id) + 1
        if count >= max(int(settings.get("no_response_escalation_count", 3)), 1):
            escalation = True

    state = _upsert_followup_state(
        db,
        ctx.workspace.id,
        payload.customer_id,
        followup_id=history.id,
        followup_date=history.followup_date_time.date(),
        followup_category_id=category.id,
        next_followup_date=next_followup_date,
        escalation_flag=escalation,
    )
    db.commit()
    db.refresh(history)
    db.refresh(state)

    followup_payload = {
        "id": history.id,
        "customer_id": history.customer_id,
        "invoice_list": history.invoice_list or [],
        "followup_date_time": history.followup_date_time,
        "followup_category_id": history.followup_category_id,
        "followup_category_name": category.category_name,
        "remark": history.remark,
        "call_start_time": history.call_start_time,
        "call_end_time": history.call_end_time,
        "call_duration_seconds": history.call_duration_seconds,
        "next_followup_date": history.next_followup_date,
        "source": history.source,
    }
    updated_state = {
        "customer_id": state.customer_id,
        "last_followup_id": state.last_followup_id,
        "last_followup_date": state.last_followup_date,
        "last_followup_category_id": state.last_followup_category_id,
        "next_followup_date": state.next_followup_date,
        "escalation_flag": bool(state.escalation_flag),
        "pinned_flag": bool(state.pinned_flag),
    }
    return {
        "id": history.id,
        "message": "Follow-up saved successfully",
        "detail": "Follow-up saved successfully",
        "followup": followup_payload,
        "updated_state": updated_state,
        "next_followup_date": history.next_followup_date,
        "call_duration_seconds": history.call_duration_seconds,
    }


@router.post("/followups/send-email")
def send_followup_email(
    payload: FollowupEmailPayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_execution", "create")),
):
    customer = (
        db.query(models.DebtorCustomer)
        .filter(models.DebtorCustomer.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomer.id == payload.customer_id)
        .first()
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found.")

    allowed_emails = _collect_customer_emails(customer)
    requested_recipient = _clean(payload.to_email).lower()
    if requested_recipient:
        if requested_recipient not in allowed_emails:
            raise HTTPException(status_code=422, detail="Recipient email must match the customer's saved contact email.")
        recipient_email = requested_recipient
    else:
        if not allowed_emails:
            raise HTTPException(status_code=422, detail="Customer contact email is missing.")
        recipient_email = sorted(allowed_emails)[0]

    subject_input = _clean(payload.subject)
    body_input = _clean(payload.body)
    if not subject_input:
        raise HTTPException(status_code=422, detail="Email subject is required.")
    if not body_input:
        raise HTTPException(status_code=422, detail="Email body is required.")

    selected_ids = sorted({int(item) for item in (payload.invoice_ids or []) if int(item) > 0})
    selected_transactions: list[models.DebtorTransaction] = []
    if selected_ids:
        selected_transactions = (
            db.query(models.DebtorTransaction)
            .filter(models.DebtorTransaction.workspace_id == ctx.workspace.id)
            .filter(models.DebtorTransaction.customer_id == customer.id)
            .filter(models.DebtorTransaction.id.in_(selected_ids))
            .all()
        )
        selected_tx_ids = {int(item.id) for item in selected_transactions}
        invalid_ids = [invoice_id for invoice_id in selected_ids if invoice_id not in selected_tx_ids]
        if invalid_ids:
            raise HTTPException(status_code=422, detail="Selected invoices are invalid for this customer.")

    settings = get_app_settings()
    app_url = str(getattr(settings, "EDOX_APP_URL", "") or "").strip() or "http://127.0.0.1:5013"
    subject, html_body, text_body = build_debtors_followup_email(
        customer_name=customer.customer_name,
        to_email=recipient_email,
        subject=subject_input,
        body_text=body_input,
        edox_app_url=app_url,
    )
    email_result = send_email(recipient_email, subject, html_body, text_body)
    followup_history_id: int | None = None

    if email_result.sent:
        _ensure_default_categories(db, ctx.workspace.id)
        settings_map = _get_settings(db, ctx.workspace.id)
        category = (
            db.query(models.DebtorFollowupCategory)
            .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
            .filter(func.upper(models.DebtorFollowupCategory.category_key) == "EMAIL_SENT")
            .first()
        )
        if category:
            next_followup_date = _default_next_followup_date(settings_map, category, date.today())
            history = models.DebtorFollowupHistory(
                workspace_id=ctx.workspace.id,
                customer_id=customer.id,
                invoice_list=[row.id for row in selected_transactions],
                followup_date_time=_now_utc(),
                followup_category_id=category.id,
                remark=f"Email sent to {recipient_email}. Subject: {subject_input}",
                call_start_time=None,
                call_end_time=None,
                call_duration_seconds=None,
                created_by=ctx.user.id,
                next_followup_date=next_followup_date,
                source="manual",
            )
            db.add(history)
            db.flush()
            state = _upsert_followup_state(
                db,
                ctx.workspace.id,
                customer.id,
                followup_id=history.id,
                followup_date=history.followup_date_time.date(),
                followup_category_id=category.id,
                next_followup_date=next_followup_date,
                escalation_flag=bool(category.escalation_flag),
            )
            db.add(state)
            followup_history_id = int(history.id)
        db.commit()

    return {
        "email_sent": bool(email_result.sent),
        "email_status": email_result.status,
        "email_warning": None if email_result.sent else email_result.detail,
        "message": "Notification email sent." if email_result.sent else (email_result.detail or "Email could not be sent."),
        "followup_history_id": followup_history_id,
    }


@router.patch("/followups/{followup_id}")
def update_followup(
    followup_id: int,
    payload: FollowupPatchPayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_execution", "edit")),
):
    row = (
        db.query(models.DebtorFollowupHistory)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupHistory.id == followup_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Follow-up history not found.")
    data = payload.model_dump(exclude_unset=True)
    if "remark" in data:
        row.remark = _clean(data["remark"])
    if "followup_category_id" in data:
        category = (
            db.query(models.DebtorFollowupCategory)
            .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
            .filter(models.DebtorFollowupCategory.id == data["followup_category_id"])
            .first()
        )
        if not category:
            raise HTTPException(status_code=404, detail="Follow-up category not found.")
        row.followup_category_id = category.id
    if "next_followup_date" in data:
        row.next_followup_date = data["next_followup_date"]
    if "call_start_time" in data:
        row.call_start_time = _to_datetime(data["call_start_time"])
    if "call_end_time" in data:
        row.call_end_time = _to_datetime(data["call_end_time"])
    if row.call_start_time and row.call_end_time:
        if row.call_end_time < row.call_start_time:
            raise HTTPException(status_code=422, detail="call_end_time cannot be before call_start_time.")
        row.call_duration_seconds = int((row.call_end_time - row.call_start_time).total_seconds())
    db.add(row)
    db.commit()
    return {"detail": "Follow-up updated."}


@router.get("/reports/aging")
def aging_report(
    include_excluded: bool = Query(default=False),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    sales_rep_id: int | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("aging_report", "view")),
):
    queue_data = _build_followup_queue(
        db,
        ctx.workspace.id,
        include_excluded=include_excluded,
        filters={
            "location": location,
            "customer_type": customer_type,
            "sales_rep_id": sales_rep_id,
            "custom_tag_1": custom_tag_1,
            "custom_tag_2": custom_tag_2,
        },
    )
    rows = []
    for item in queue_data["items"]:
        rows.append(
            {
                "customer_id": item["customer_id"],
                "customer_name": item["customer_name"],
                "location": item["location"],
                "sales_rep": item["assigned_sales_rep_name"],
                "highest_aging_bucket": item["highest_bucket_name"],
                "max_aging_days": item["max_aging_days"],
                "bill_count": item["bill_count"],
                "total_outstanding": item["total_outstanding"],
                "is_excluded": item["is_excluded"],
            }
        )
    total_outstanding = sum(float(row["total_outstanding"]) for row in rows)
    return {
        "latest_batch_id": queue_data["latest_batch"].id if queue_data["latest_batch"] else None,
        "rows": rows,
        "total_outstanding": round(total_outstanding, 2),
    }


@router.get("/reports/followup-summary")
def followup_summary_report(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("dashboard", "view")),
):
    queue_data = _build_followup_queue(db, ctx.workspace.id, include_excluded=False)
    summary: dict[str, dict[str, Any]] = {}
    for item in queue_data["items"]:
        category_name = item.get("last_followup_category") or "Uncategorized"
        key = (
            f"{item.get('assigned_sales_rep_name') or 'Unassigned'}|"
            f"{item.get('location') or 'Unknown'}|"
            f"{category_name}|"
            f"{item.get('highest_bucket_name') or 'Unbucketed'}"
        )
        row = summary.get(key)
        if not row:
            row = {
                "sales_rep": item.get("assigned_sales_rep_name") or "Unassigned",
                "location": item.get("location") or "Unknown",
                "category": category_name,
                "aging_bucket": item.get("highest_bucket_name") or "Unbucketed",
                "customer_count": 0,
                "bill_count": 0,
                "total_outstanding": 0.0,
                "overdue_followups": 0,
                "promises_to_pay": 0,
                "disputes": 0,
            }
            summary[key] = row
        row["customer_count"] += 1
        row["bill_count"] += int(item.get("bill_count") or 0)
        row["total_outstanding"] += float(item.get("total_outstanding") or 0)
        if item.get("due_status") == "OVERDUE":
            row["overdue_followups"] += 1
        category_text = _clean(category_name).upper()
        if "PROMISE" in category_text:
            row["promises_to_pay"] += 1
        if "DISPUTE" in category_text:
            row["disputes"] += 1
    rows = list(summary.values())
    rows.sort(
        key=lambda item: (
            _clean(item.get("sales_rep")).lower(),
            _clean(item.get("location")).lower(),
            _clean(item.get("category")).lower(),
            _clean(item.get("aging_bucket")).lower(),
        )
    )
    return {"rows": rows}


@router.get("/reports/daily-followups")
def daily_followups_report(
    report_date: date | None = Query(default=None),
    include_excluded: bool = Query(default=False),
    sales_rep_id: int | None = Query(default=None),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_queue", "view")),
):
    target_date = report_date or date.today()
    queue_data = _build_followup_queue(
        db,
        ctx.workspace.id,
        include_excluded=include_excluded,
        filters={
            "sales_rep_id": sales_rep_id,
            "location": location,
            "customer_type": customer_type,
            "custom_tag_1": custom_tag_1,
            "custom_tag_2": custom_tag_2,
        },
    )
    by_customer = {item["customer_id"]: item for item in queue_data["items"]}
    state_rows = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomerFollowupState.next_followup_date == target_date)
        .all()
    )
    history_map: dict[int, models.DebtorFollowupHistory] = {}
    history_ids = [row.last_followup_id for row in state_rows if row.last_followup_id]
    if history_ids:
        rows = (
            db.query(models.DebtorFollowupHistory)
            .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
            .filter(models.DebtorFollowupHistory.id.in_(history_ids))
            .all()
        )
        history_map = {row.id: row for row in rows}

    result_rows = []
    for state in state_rows:
        queue_row = by_customer.get(state.customer_id)
        if not queue_row:
            continue
        last_history = history_map.get(state.last_followup_id) if state.last_followup_id else None
        result_rows.append(
            {
                "sales_rep": queue_row.get("assigned_sales_rep_name"),
                "customer_id": queue_row.get("customer_id"),
                "customer_name": queue_row.get("customer_name"),
                "outstanding": queue_row.get("total_outstanding"),
                "bill_count": queue_row.get("bill_count"),
                "highest_aging_bucket": queue_row.get("highest_bucket_name"),
                "last_followup_category": queue_row.get("last_followup_category"),
                "last_remark": last_history.remark if last_history else None,
                "next_followup_date": state.next_followup_date,
            }
        )
    return {"date": target_date, "rows": result_rows}


@router.get("/reports/manual-followups")
def manual_followups_report(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("manual_followups", "view")),
):
    rows = (
        db.query(models.DebtorFollowupHistory, models.DebtorCustomer.customer_name, models.DebtorFollowupCategory.category_name)
        .join(models.DebtorCustomer, models.DebtorCustomer.id == models.DebtorFollowupHistory.customer_id)
        .outerjoin(models.DebtorFollowupCategory, models.DebtorFollowupCategory.id == models.DebtorFollowupHistory.followup_category_id)
        .filter(models.DebtorFollowupHistory.workspace_id == ctx.workspace.id)
        .filter(models.DebtorFollowupHistory.source == "manual")
        .order_by(models.DebtorFollowupHistory.followup_date_time.desc(), models.DebtorFollowupHistory.id.desc())
        .all()
    )
    return {
        "rows": [
            {
                "id": history.id,
                "followup_date_time": history.followup_date_time,
                "customer": customer_name,
                "category": category_name,
                "remark": history.remark,
                "source": history.source,
                "created_by": history.created_by,
            }
            for history, customer_name, category_name in rows
        ]
    }


@router.get("/calendar")
def calendar_view(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    include_excluded: bool = Query(default=False),
    sales_rep_id: int | None = Query(default=None),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("calendar_view", "view")),
):
    today = date.today()
    month_start = date(today.year, today.month, 1)
    if today.month == 12:
        next_month_start = date(today.year + 1, 1, 1)
    else:
        next_month_start = date(today.year, today.month + 1, 1)
    start = start_date or month_start
    end = end_date or (next_month_start - timedelta(days=1))

    queue_data = _build_followup_queue(
        db,
        ctx.workspace.id,
        include_excluded=include_excluded,
        filters={
            "sales_rep_id": sales_rep_id,
            "location": location,
            "customer_type": customer_type,
            "custom_tag_1": custom_tag_1,
            "custom_tag_2": custom_tag_2,
        },
    )
    outstanding_by_customer = {row["customer_id"]: float(row["total_outstanding"]) for row in queue_data["items"]}
    allowed_customer_ids = set(outstanding_by_customer.keys())
    if not allowed_customer_ids:
        return {
            "start_date": start,
            "end_date": end,
            "rows": [],
        }

    state_rows = (
        db.query(models.DebtorCustomerFollowupState)
        .filter(models.DebtorCustomerFollowupState.workspace_id == ctx.workspace.id)
        .filter(models.DebtorCustomerFollowupState.next_followup_date >= start)
        .filter(models.DebtorCustomerFollowupState.next_followup_date <= end)
        .all()
    )
    date_map: dict[str, dict[str, Any]] = {}
    for row in state_rows:
        if not row.next_followup_date:
            continue
        if allowed_customer_ids and int(row.customer_id) not in allowed_customer_ids:
            continue
        key = row.next_followup_date.isoformat()
        slot = date_map.get(key)
        if not slot:
            slot = {"date": row.next_followup_date, "followup_count": 0, "total_outstanding": 0.0}
            date_map[key] = slot
        slot["followup_count"] += 1
        slot["total_outstanding"] += outstanding_by_customer.get(row.customer_id, 0.0)
    return {
        "start_date": start,
        "end_date": end,
        "rows": list(date_map.values()),
    }


@router.get("/export/aging")
def export_aging(
    include_excluded: bool = Query(default=False),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    sales_rep_id: int | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("aging_report", "export")),
):
    report = aging_report(
        include_excluded=include_excluded,
        location=location,
        customer_type=customer_type,
        sales_rep_id=sales_rep_id,
        custom_tag_1=custom_tag_1,
        custom_tag_2=custom_tag_2,
        db=db,
        ctx=ctx,
    )
    return _csv_response("debtors_aging_report.csv", report["rows"])


@router.get("/export/daily-followups")
def export_daily_followups(
    report_date: date | None = Query(default=None),
    include_excluded: bool = Query(default=False),
    sales_rep_id: int | None = Query(default=None),
    location: str | None = Query(default=None),
    customer_type: str | None = Query(default=None),
    custom_tag_1: str | None = Query(default=None),
    custom_tag_2: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("followup_queue", "export")),
):
    report = daily_followups_report(
        report_date=report_date,
        include_excluded=include_excluded,
        sales_rep_id=sales_rep_id,
        location=location,
        customer_type=customer_type,
        custom_tag_1=custom_tag_1,
        custom_tag_2=custom_tag_2,
        db=db,
        ctx=ctx,
    )
    return _csv_response("debtors_daily_followups.csv", report["rows"])


@router.get("/settings")
def get_settings(
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "view")),
):
    _ensure_default_categories(db, ctx.workspace.id)
    _ensure_default_aging_buckets(db, ctx.workspace.id)
    db.commit()
    buckets = _load_buckets(db, ctx.workspace.id)
    categories = (
        db.query(models.DebtorFollowupCategory)
        .filter(models.DebtorFollowupCategory.workspace_id == ctx.workspace.id)
        .order_by(models.DebtorFollowupCategory.category_name.asc(), models.DebtorFollowupCategory.id.asc())
        .all()
    )
    return {
        "settings": _get_settings(db, ctx.workspace.id),
        "aging_buckets": [_serialize_bucket(item) for item in buckets],
        "categories": [_serialize_category(item) for item in categories],
    }


@router.patch("/settings")
def update_settings(
    payload: SettingsUpdatePayload,
    db: Session = Depends(get_db),
    ctx: AccessContext = Depends(_require_access("settings", "edit")),
):
    data = payload.model_dump(exclude_unset=True)
    if "no_response_escalation_count" in data and data["no_response_escalation_count"] is not None:
        data["no_response_escalation_count"] = max(int(data["no_response_escalation_count"]), 1)
    if "default_dispute_next_days" in data and data["default_dispute_next_days"] is not None:
        data["default_dispute_next_days"] = max(int(data["default_dispute_next_days"]), 1)
    settings = _set_settings(db, ctx.workspace.id, data)
    db.commit()
    return {"detail": "Settings updated.", "settings": settings}
