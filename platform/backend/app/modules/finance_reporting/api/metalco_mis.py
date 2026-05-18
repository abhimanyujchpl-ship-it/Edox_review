from __future__ import annotations

import calendar
import re
from datetime import date, datetime, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, func as sqlfunc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_roles
from app.models.company import Company
from app.models.masters import CostCentreMaster, LedgerMaster, VoucherTypeMaster
from app.models.metalco_mis import (
    MetalcoMisCategory,
    MetalcoMisCostCentre,
    MetalcoMisCostCentreMapping,
    MetalcoMisLedger,
    MetalcoMisLedgerMapping,
    MetalcoMisStructureItem,
    MetalcoMisTransaction,
    MetalcoMisVoucherType,
    MetalcoMisVoucherTypeMapping,
)
from app.models.tenancy import EntityBranch
from app.models.voucher import VoucherHeader, VoucherLedgerLine

router = APIRouter(prefix="/api/metalco-mis", tags=["Metalco MIS"])

BLOCK_A_METRIC_KEYS = [
    "sales",
    "purchases",
    "gross_profit",
    "collections",
    "payments",
    "interest_cost",
    "closing_stock",
    "inventory_days",
    "debtor_days",
]

BLOCK_B_EQUITY_LIAB_KEYS = ["profit_loss", "branch_balance", "payables", "others"]
BLOCK_B_ASSET_KEYS = ["stock", "debtors", "others"]

SALES_KEYWORDS = ("sale", "sales", "outward")
PURCHASE_KEYWORDS = ("purchase", "purchases", "inward")
COLLECTION_KEYWORDS = ("receipt", "collection", "receive", "received")
PAYMENT_KEYWORDS = ("payment", "paid", "payout", "disbursement")
INTEREST_KEYWORDS = ("interest", "finance cost")
STOCK_KEYWORDS = ("stock", "inventory")
DEBTOR_KEYWORDS = ("debtor", "debtors", "receivable", "receivables")
PAYABLE_KEYWORDS = ("creditor", "creditors", "payable", "payables")
ASSET_KEYWORDS = (
    "asset",
    "assets",
    "cash",
    "bank",
    "advance",
    "deposit",
    "stock",
    "inventory",
    "debtor",
    "receivable",
)
LIABILITY_KEYWORDS = (
    "liability",
    "liabilities",
    "loan",
    "payable",
    "payables",
    "creditor",
    "creditors",
    "provision",
    "duty",
    "tax",
)


def _ensure_company_exists(db: Session, company_id: int) -> None:
    exists = db.query(Company.id).filter(Company.id == company_id).first()
    if not exists:
        raise HTTPException(status_code=404, detail="Company not found")


def _to_float(value: Any) -> float:
    if value is None:
        return 0.0
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().lower()


def _slug_part(value: Any) -> str:
    raw = str(value or "").strip().lower()
    if not raw:
        return ""
    normalized = re.sub(r"[^a-z0-9]+", "_", raw)
    normalized = re.sub(r"_+", "_", normalized).strip("_")
    return normalized


def _build_identifier_base(statement_type: str, main_category: str, sub_category: str) -> str:
    prefix = "pl" if statement_type == "profit_loss" else "bs"
    parts = [prefix, _slug_part(main_category), _slug_part(sub_category)]
    filtered = [part for part in parts if part]
    return "_".join(filtered)[:150] or prefix


def _resolve_structure_identifier(
    db: Session,
    *,
    company_id: int,
    statement_type: str,
    main_category: str,
    sub_category: str,
    preferred_identifier: str | None = None,
    exclude_id: int | None = None,
) -> str:
    base = (preferred_identifier or "").strip() or _build_identifier_base(statement_type, main_category, sub_category)
    base = re.sub(r"[^a-zA-Z0-9_]+", "_", base).strip("_").lower()[:150] or "identifier"
    candidate = base
    suffix = 2

    while True:
        q = db.query(MetalcoMisStructureItem.id).filter(
            MetalcoMisStructureItem.company_id == company_id,
            sqlfunc.lower(MetalcoMisStructureItem.identifier) == candidate.lower(),
        )
        if exclude_id:
            q = q.filter(MetalcoMisStructureItem.id != exclude_id)
        exists = q.first()
        if not exists:
            return candidate
        candidate = f"{base}_{suffix}"[:160]
        suffix += 1


def _valid_structure_identifiers(db: Session, company_id: int) -> set[str]:
    return {
        _normalize_key(identifier)
        for (identifier,) in (
            db.query(MetalcoMisStructureItem.identifier)
            .filter(
                MetalcoMisStructureItem.company_id == company_id,
                MetalcoMisStructureItem.is_active == True,
            )
            .all()
        )
        if str(identifier or "").strip()
    }


def _valid_cost_centre_names(db: Session, company_id: int) -> set[str]:
    return {
        _normalize_key(name)
        for (name,) in (
            db.query(MetalcoMisCostCentre.name)
            .filter(MetalcoMisCostCentre.company_id == company_id)
            .all()
        )
        if str(name or "").strip()
    }


def _valid_voucher_type_names(db: Session, company_id: int) -> set[str]:
    return {
        _normalize_key(name)
        for (name,) in (
            db.query(MetalcoMisVoucherType.name)
            .filter(MetalcoMisVoucherType.company_id == company_id)
            .all()
        )
        if str(name or "").strip()
    }


def _active_branch_name_by_id(db: Session, company_id: int) -> dict[int, str]:
    rows = (
        db.query(EntityBranch.id, EntityBranch.branch_name)
        .filter(EntityBranch.entity_id == company_id, EntityBranch.is_active == True)
        .order_by(EntityBranch.is_primary.desc(), EntityBranch.id.asc())
        .all()
    )
    out: dict[int, str] = {}
    for row_id, row_name in rows:
        if row_id is None:
            continue
        out[int(row_id)] = str(row_name or "").strip() or f"Branch {int(row_id)}"
    return out


def _encode_branch_mapping_identifier(branch_id: int) -> str:
    return f"branch:{int(branch_id)}"


def _decode_branch_mapping_identifier(value: Any) -> int | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.isdigit():
        return int(raw)
    match = re.match(r"^branch:(\d+)$", raw.lower())
    if match:
        return int(match.group(1))
    return None


def _valid_ledger_names(db: Session, company_id: int) -> set[str]:
    return {
        _normalize_key(name)
        for (name,) in (
            db.query(MetalcoMisLedger.name)
            .filter(MetalcoMisLedger.company_id == company_id)
            .all()
        )
        if str(name or "").strip()
    }


def _contains_any(text: str, keywords: tuple[str, ...]) -> bool:
    if not text:
        return False
    return any(keyword in text for keyword in keywords)


def _month_key(value: date) -> str:
    return value.strftime("%Y-%m")


def _month_label(month_key: str) -> str:
    try:
        parsed = datetime.strptime(f"{month_key}-01", "%Y-%m-%d").date()
    except ValueError:
        return month_key
    return parsed.strftime("%b %Y")


def _days_in_month(month_key: str) -> int:
    try:
        year_str, month_str = month_key.split("-", 1)
        return int(calendar.monthrange(int(year_str), int(month_str))[1])
    except (ValueError, TypeError):
        return 30


def _round2(value: float) -> float:
    return round(_to_float(value), 2)


class CopyRequestIn(BaseModel):
    company_id: int


class MetalcoMisLedgerOut(BaseModel):
    id: int
    company_id: int
    name: str
    parent: Optional[str]
    primary_group: Optional[str]
    is_revenue: bool
    opening_balance: float
    closing_balance: float
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisVoucherTypeOut(BaseModel):
    id: int
    company_id: int
    name: str
    parent: Optional[str]
    numbering_method: Optional[str]
    is_active: bool
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisCostCentreOut(BaseModel):
    id: int
    company_id: int
    name: str
    parent: Optional[str]
    category: Optional[str]
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisTransactionOut(BaseModel):
    id: int
    company_id: int
    source_voucher_id: Optional[int]
    source_line_id: Optional[int]
    voucher_date: date
    voucher_ref: Optional[str]
    voucher_type: Optional[str]
    ledger_name: str
    ledger_group: Optional[str]
    dr_amount: float
    cr_amount: float
    party_name: Optional[str]
    narration: Optional[str]
    cost_centre: Optional[str]
    branch_name: Optional[str]
    source_kind: str
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisTransactionCopyIn(BaseModel):
    company_id: int
    from_date: Optional[date] = None
    to_date: Optional[date] = None
    max_rows: int = 10000


class MetalcoMisBranchOut(BaseModel):
    id: int
    branch_name: str
    branch_code: Optional[str]
    is_primary: bool
    is_active: bool

    class Config:
        from_attributes = True


class MetalcoMisCategoryIn(BaseModel):
    statement_type: Literal["profit_loss", "balance_sheet"]
    main_category: str = Field(min_length=1, max_length=255)
    sub_category: str = Field(min_length=1, max_length=255)
    is_active: bool = True


class MetalcoMisCategoryOut(BaseModel):
    id: int
    company_id: int
    statement_type: str
    main_category: str
    sub_category: str
    is_active: bool
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisStructureIn(BaseModel):
    statement_type: Literal["profit_loss", "balance_sheet"]
    main_category: str = Field(min_length=1, max_length=255)
    sub_category: str = Field(min_length=1, max_length=255)
    identifier: Optional[str] = None
    display_order: int = 0


class MetalcoMisStructureOut(BaseModel):
    id: int
    company_id: int
    statement_type: str
    main_category: str
    sub_category: str
    identifier: str
    display_order: int
    is_active: bool
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class CostCentreMappingIn(BaseModel):
    cost_centre_name: str = Field(min_length=1, max_length=500)
    identifier: str = Field(min_length=1, max_length=160)


class VoucherTypeMappingIn(BaseModel):
    voucher_type_name: str = Field(min_length=1, max_length=255)
    branch_id: int = Field(gt=0)


class LedgerMappingIn(BaseModel):
    ledger_name: str = Field(min_length=1, max_length=500)
    identifier: str = Field(min_length=1, max_length=160)


class CostCentreMappingBulkIn(BaseModel):
    company_id: int
    rows: list[CostCentreMappingIn]


class VoucherTypeMappingBulkIn(BaseModel):
    company_id: int
    rows: list[VoucherTypeMappingIn]


class LedgerMappingBulkIn(BaseModel):
    company_id: int
    rows: list[LedgerMappingIn]


class MetalcoMisCostCentreMappingOut(BaseModel):
    id: int
    company_id: int
    cost_centre_name: str
    identifier: str
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisVoucherTypeMappingOut(BaseModel):
    id: int
    company_id: int
    voucher_type_name: str
    branch_id: Optional[int]
    branch_name: Optional[str]
    identifier: str
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class MetalcoMisLedgerMappingOut(BaseModel):
    id: int
    company_id: int
    ledger_name: str
    identifier: str
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


def _list_connector_transaction_rows(
    db: Session,
    *,
    company_id: int,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    search: Optional[str] = None,
    max_rows: int = 10000,
    include_total_count: bool = True,
) -> tuple[int, bool, list[dict[str, Any]]]:
    max_rows = max(100, min(50000, int(max_rows or 10000)))

    q = (
        db.query(
            VoucherHeader.id.label("voucher_id"),
            VoucherHeader.voucher_date.label("voucher_date"),
            VoucherHeader.voucher_number.label("voucher_ref"),
            VoucherHeader.voucher_type.label("voucher_type"),
            VoucherHeader.party_name.label("party_name"),
            VoucherHeader.narration.label("narration"),
            VoucherLedgerLine.id.label("line_id"),
            VoucherLedgerLine.ledger_name.label("ledger_name"),
            VoucherLedgerLine.amount.label("amount"),
            VoucherLedgerLine.is_debit.label("is_debit"),
            VoucherLedgerLine.cost_centre.label("cost_centre"),
            LedgerMaster.parent.label("ledger_group"),
            EntityBranch.branch_name.label("branch_name"),
        )
        .join(VoucherLedgerLine, VoucherLedgerLine.voucher_id == VoucherHeader.id)
        .outerjoin(
            LedgerMaster,
            and_(
                LedgerMaster.company_id == VoucherHeader.company_id,
                sqlfunc.lower(sqlfunc.coalesce(LedgerMaster.name, ""))
                == sqlfunc.lower(sqlfunc.coalesce(VoucherLedgerLine.ledger_name, "")),
            ),
        )
        .outerjoin(EntityBranch, EntityBranch.id == VoucherHeader.branch_id)
        .filter(VoucherHeader.company_id == company_id)
    )
    if from_date:
        q = q.filter(VoucherHeader.voucher_date >= from_date)
    if to_date:
        q = q.filter(VoucherHeader.voucher_date <= to_date)
    if search:
        pattern = f"%{search.strip()}%"
        q = q.filter(
            VoucherLedgerLine.ledger_name.ilike(pattern)
            | VoucherHeader.voucher_type.ilike(pattern)
            | VoucherHeader.voucher_number.ilike(pattern)
            | VoucherHeader.party_name.ilike(pattern)
        )
    rows = (
        q.order_by(
            VoucherHeader.voucher_date.desc(),
            VoucherHeader.id.desc(),
            VoucherLedgerLine.id.asc(),
        )
        .limit(max_rows + 1)
        .all()
    )
    truncated = len(rows) > max_rows
    rows = rows[:max_rows]

    if include_total_count:
        base_count = (
            db.query(sqlfunc.count(VoucherLedgerLine.id))
            .select_from(VoucherLedgerLine)
            .join(VoucherHeader, VoucherLedgerLine.voucher_id == VoucherHeader.id)
            .filter(VoucherHeader.company_id == company_id)
        )
        if from_date:
            base_count = base_count.filter(VoucherHeader.voucher_date >= from_date)
        if to_date:
            base_count = base_count.filter(VoucherHeader.voucher_date <= to_date)
        if search:
            pattern = f"%{search.strip()}%"
            base_count = base_count.filter(
                VoucherLedgerLine.ledger_name.ilike(pattern)
                | VoucherHeader.voucher_type.ilike(pattern)
                | VoucherHeader.voucher_number.ilike(pattern)
                | VoucherHeader.party_name.ilike(pattern)
            )
        total_source_rows = int(base_count.scalar() or 0)
    else:
        # Avoid expensive full-count query during copy operations; this is a lower-bound value.
        total_source_rows = max_rows if truncated else len(rows)

    return (
        total_source_rows,
        truncated,
        [
            {
                "source_voucher_id": int(row.voucher_id),
                "source_line_id": int(row.line_id),
                "voucher_date": row.voucher_date,
                "voucher_ref": row.voucher_ref,
                "voucher_type": row.voucher_type,
                "ledger_name": row.ledger_name,
                "ledger_group": row.ledger_group,
                "dr_amount": _to_float(row.amount) if bool(row.is_debit) else 0.0,
                "cr_amount": 0.0 if bool(row.is_debit) else _to_float(row.amount),
                "party_name": row.party_name,
                "narration": row.narration,
                "cost_centre": row.cost_centre,
                "branch_name": row.branch_name,
            }
            for row in rows
        ],
    )


@router.get("/ledgers")
def list_ledgers(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(MetalcoMisLedger).filter(MetalcoMisLedger.company_id == company_id)
    if search:
        q = q.filter(MetalcoMisLedger.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(MetalcoMisLedger.name), MetalcoMisLedger.id.asc()).all()
    return [
        {
            **MetalcoMisLedgerOut.model_validate(row).model_dump(),
            "opening_balance": _to_float(row.opening_balance),
            "closing_balance": _to_float(row.closing_balance),
        }
        for row in rows
    ]


@router.get("/ledgers/connectors")
def list_connector_ledgers(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(LedgerMaster).filter(LedgerMaster.company_id == company_id)
    if search:
        q = q.filter(LedgerMaster.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(LedgerMaster.name), LedgerMaster.id.asc()).all()
    return [
        {
            "id": int(row.id),
            "name": row.name,
            "parent": row.parent,
            "primary_group": row.primary_group,
            "is_revenue": bool(row.is_revenue),
            "opening_balance": _to_float(row.opening_balance),
            "closing_balance": _to_float(row.closing_balance),
        }
        for row in rows
    ]


@router.post("/ledgers/copy-from-connectors")
def copy_ledgers_from_connectors(
    payload: CopyRequestIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    source_rows = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id == payload.company_id)
        .order_by(sqlfunc.lower(LedgerMaster.name), LedgerMaster.id.asc())
        .all()
    )
    deduped: dict[str, LedgerMaster] = {}
    for row in source_rows:
        key = _normalize_key(row.name)
        if not key or key in deduped:
            continue
        deduped[key] = row

    db.query(MetalcoMisLedger).filter(MetalcoMisLedger.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if deduped:
        db.bulk_save_objects(
            [
                MetalcoMisLedger(
                    company_id=payload.company_id,
                    name=row.name,
                    parent=row.parent,
                    primary_group=row.primary_group,
                    is_revenue=bool(row.is_revenue),
                    opening_balance=row.opening_balance or 0,
                    closing_balance=row.closing_balance or 0,
                    source_kind="connector",
                )
                for row in deduped.values()
            ]
        )

    valid_names = set(deduped.keys())
    if valid_names:
        mappings = (
            db.query(MetalcoMisLedgerMapping)
            .filter(MetalcoMisLedgerMapping.company_id == payload.company_id)
            .all()
        )
        for row in mappings:
            if _normalize_key(row.ledger_name) not in valid_names:
                db.delete(row)
    else:
        db.query(MetalcoMisLedgerMapping).filter(
            MetalcoMisLedgerMapping.company_id == payload.company_id
        ).delete(synchronize_session=False)

    db.commit()
    return {"ok": True, "count": len(deduped)}


@router.get("/voucher-types")
def list_voucher_types(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(MetalcoMisVoucherType).filter(MetalcoMisVoucherType.company_id == company_id)
    if search:
        q = q.filter(MetalcoMisVoucherType.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(MetalcoMisVoucherType.name), MetalcoMisVoucherType.id.asc()).all()
    return [MetalcoMisVoucherTypeOut.model_validate(row).model_dump() for row in rows]


@router.get("/voucher-types/connectors")
def list_connector_voucher_types(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(VoucherTypeMaster).filter(VoucherTypeMaster.company_id == company_id)
    if search:
        q = q.filter(VoucherTypeMaster.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(VoucherTypeMaster.name), VoucherTypeMaster.id.asc()).all()
    return [
        {
            "id": int(row.id),
            "name": row.name,
            "parent": row.parent,
            "numbering_method": row.numbering_method,
            "is_active": bool(row.is_active),
        }
        for row in rows
    ]


@router.post("/voucher-types/copy-from-connectors")
def copy_voucher_types_from_connectors(
    payload: CopyRequestIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    source_rows = (
        db.query(VoucherTypeMaster)
        .filter(VoucherTypeMaster.company_id == payload.company_id)
        .order_by(sqlfunc.lower(VoucherTypeMaster.name), VoucherTypeMaster.id.asc())
        .all()
    )
    deduped: dict[str, VoucherTypeMaster] = {}
    for row in source_rows:
        key = _normalize_key(row.name)
        if not key or key in deduped:
            continue
        deduped[key] = row

    db.query(MetalcoMisVoucherType).filter(MetalcoMisVoucherType.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if deduped:
        db.bulk_save_objects(
            [
                MetalcoMisVoucherType(
                    company_id=payload.company_id,
                    name=row.name,
                    parent=row.parent,
                    numbering_method=row.numbering_method,
                    is_active=bool(row.is_active),
                    source_kind="connector",
                )
                for row in deduped.values()
            ]
        )

    valid_names = set(deduped.keys())
    if valid_names:
        mappings = (
            db.query(MetalcoMisVoucherTypeMapping)
            .filter(MetalcoMisVoucherTypeMapping.company_id == payload.company_id)
            .all()
        )
        for row in mappings:
            if _normalize_key(row.voucher_type_name) not in valid_names:
                db.delete(row)
    else:
        db.query(MetalcoMisVoucherTypeMapping).filter(
            MetalcoMisVoucherTypeMapping.company_id == payload.company_id
        ).delete(synchronize_session=False)

    db.commit()
    return {"ok": True, "count": len(deduped)}


@router.get("/cost-centres")
def list_cost_centres(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(MetalcoMisCostCentre).filter(MetalcoMisCostCentre.company_id == company_id)
    if search:
        q = q.filter(MetalcoMisCostCentre.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(MetalcoMisCostCentre.name), MetalcoMisCostCentre.id.asc()).all()
    return [MetalcoMisCostCentreOut.model_validate(row).model_dump() for row in rows]


@router.get("/cost-centres/connectors")
def list_connector_cost_centres(
    company_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(CostCentreMaster).filter(CostCentreMaster.company_id == company_id)
    if search:
        q = q.filter(CostCentreMaster.name.ilike(f"%{search.strip()}%"))
    rows = q.order_by(sqlfunc.lower(CostCentreMaster.name), CostCentreMaster.id.asc()).all()
    return [
        {
            "id": int(row.id),
            "name": row.name,
            "parent": row.parent,
            "category": row.category,
        }
        for row in rows
    ]


@router.get("/branches")
def list_entity_branches(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == company_id)
        .order_by(EntityBranch.is_primary.desc(), EntityBranch.id.asc())
        .all()
    )
    return [
        {
            "id": int(row.id),
            "branch_name": row.branch_name,
            "branch_code": row.branch_code,
            "is_primary": bool(row.is_primary),
            "is_active": bool(row.is_active),
        }
        for row in rows
    ]


@router.post("/cost-centres/copy-from-connectors")
def copy_cost_centres_from_connectors(
    payload: CopyRequestIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)

    source_rows = (
        db.query(CostCentreMaster)
        .filter(CostCentreMaster.company_id == payload.company_id)
        .order_by(sqlfunc.lower(CostCentreMaster.name), CostCentreMaster.id.asc())
        .all()
    )
    deduped: dict[str, CostCentreMaster] = {}
    for row in source_rows:
        key = _normalize_key(row.name)
        if not key or key in deduped:
            continue
        deduped[key] = row

    db.query(MetalcoMisCostCentre).filter(MetalcoMisCostCentre.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if deduped:
        db.bulk_save_objects(
            [
                MetalcoMisCostCentre(
                    company_id=payload.company_id,
                    name=row.name,
                    parent=row.parent,
                    category=row.category,
                    source_kind="connector",
                )
                for row in deduped.values()
            ]
        )

    valid_names = set(deduped.keys())
    if valid_names:
        mappings = (
            db.query(MetalcoMisCostCentreMapping)
            .filter(MetalcoMisCostCentreMapping.company_id == payload.company_id)
            .all()
        )
        for row in mappings:
            if _normalize_key(row.cost_centre_name) not in valid_names:
                db.delete(row)
    else:
        db.query(MetalcoMisCostCentreMapping).filter(
            MetalcoMisCostCentreMapping.company_id == payload.company_id
        ).delete(synchronize_session=False)

    db.commit()
    return {"ok": True, "count": len(deduped)}


@router.get("/transactions")
def list_transactions(
    company_id: int,
    search: Optional[str] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    page: int = 1,
    page_size: int = 500,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    page = max(1, int(page or 1))
    page_size = max(1, min(5000, int(page_size or 500)))

    q = db.query(MetalcoMisTransaction).filter(MetalcoMisTransaction.company_id == company_id)
    if search:
        pattern = f"%{search.strip()}%"
        q = q.filter(
            MetalcoMisTransaction.ledger_name.ilike(pattern)
            | MetalcoMisTransaction.voucher_type.ilike(pattern)
            | MetalcoMisTransaction.voucher_ref.ilike(pattern)
            | MetalcoMisTransaction.party_name.ilike(pattern)
        )
    if from_date:
        q = q.filter(MetalcoMisTransaction.voucher_date >= from_date)
    if to_date:
        q = q.filter(MetalcoMisTransaction.voucher_date <= to_date)

    total = q.count()
    rows = (
        q.order_by(
            MetalcoMisTransaction.voucher_date.desc(),
            MetalcoMisTransaction.source_voucher_id.desc(),
            MetalcoMisTransaction.source_line_id.asc(),
            MetalcoMisTransaction.id.asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                **MetalcoMisTransactionOut.model_validate(row).model_dump(),
                "dr_amount": _to_float(row.dr_amount),
                "cr_amount": _to_float(row.cr_amount),
            }
            for row in rows
        ],
    }


@router.get("/transactions/connectors")
def list_connector_transactions(
    company_id: int,
    search: Optional[str] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    max_rows: int = 2000,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    total_source, truncated, rows = _list_connector_transaction_rows(
        db,
        company_id=company_id,
        from_date=from_date,
        to_date=to_date,
        search=search,
        max_rows=max_rows,
        include_total_count=False,
    )
    max_rows = max(100, min(50000, int(max_rows or 2000)))
    return {
        "total_source_rows": total_source,
        "rows_returned": len(rows),
        "truncated": truncated,
        "max_rows": max_rows,
        "items": rows,
    }


@router.post("/transactions/copy-from-connectors")
def copy_transactions_from_connectors(
    payload: MetalcoMisTransactionCopyIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    max_rows = max(100, min(50000, int(payload.max_rows or 10000)))
    total_source, truncated, rows = _list_connector_transaction_rows(
        db,
        company_id=payload.company_id,
        from_date=payload.from_date,
        to_date=payload.to_date,
        max_rows=payload.max_rows,
        include_total_count=False,
    )

    db.query(MetalcoMisTransaction).filter(MetalcoMisTransaction.company_id == payload.company_id).delete(
        synchronize_session=False
    )
    if rows:
        insert_rows = [
            {
                "company_id": payload.company_id,
                "source_voucher_id": row["source_voucher_id"],
                "source_line_id": row["source_line_id"],
                "voucher_date": row["voucher_date"],
                "voucher_ref": row["voucher_ref"],
                "voucher_type": row["voucher_type"],
                "ledger_name": row["ledger_name"],
                "ledger_group": row["ledger_group"],
                "dr_amount": row["dr_amount"],
                "cr_amount": row["cr_amount"],
                "party_name": row["party_name"],
                "narration": row["narration"],
                "cost_centre": row["cost_centre"],
                "branch_name": row["branch_name"],
                "source_kind": "connector",
            }
            for row in rows
        ]
        chunk_size = 5000
        for idx in range(0, len(insert_rows), chunk_size):
            db.bulk_insert_mappings(MetalcoMisTransaction, insert_rows[idx : idx + chunk_size])
    db.commit()
    return {
        "ok": True,
        "copied_rows": len(rows),
        "total_source_rows": total_source,
        "truncated": truncated,
        "max_rows": max_rows,
    }


@router.get("/categories")
def list_categories(
    company_id: int,
    statement_type: Optional[Literal["profit_loss", "balance_sheet"]] = None,
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(MetalcoMisCategory).filter(MetalcoMisCategory.company_id == company_id)
    if statement_type:
        q = q.filter(MetalcoMisCategory.statement_type == statement_type)
    if not include_inactive:
        q = q.filter(MetalcoMisCategory.is_active == True)
    rows = (
        q.order_by(
            MetalcoMisCategory.statement_type.asc(),
            sqlfunc.lower(MetalcoMisCategory.main_category),
            sqlfunc.lower(MetalcoMisCategory.sub_category),
            MetalcoMisCategory.id.asc(),
        )
        .all()
    )
    return [MetalcoMisCategoryOut.model_validate(row).model_dump() for row in rows]


@router.post("/categories")
def create_category(
    company_id: int,
    payload: MetalcoMisCategoryIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    main_category = payload.main_category.strip()
    sub_category = payload.sub_category.strip()

    duplicate = (
        db.query(MetalcoMisCategory.id)
        .filter(
            MetalcoMisCategory.company_id == company_id,
            MetalcoMisCategory.statement_type == payload.statement_type,
            sqlfunc.lower(MetalcoMisCategory.main_category) == main_category.lower(),
            sqlfunc.lower(MetalcoMisCategory.sub_category) == sub_category.lower(),
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail="Category combination already exists.")

    row = MetalcoMisCategory(
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        is_active=bool(payload.is_active),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return MetalcoMisCategoryOut.model_validate(row).model_dump()


@router.put("/categories/{category_id}")
def update_category(
    category_id: int,
    payload: MetalcoMisCategoryIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = db.query(MetalcoMisCategory).filter(MetalcoMisCategory.id == category_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Category row not found.")

    main_category = payload.main_category.strip()
    sub_category = payload.sub_category.strip()
    duplicate = (
        db.query(MetalcoMisCategory.id)
        .filter(
            MetalcoMisCategory.company_id == row.company_id,
            MetalcoMisCategory.statement_type == payload.statement_type,
            sqlfunc.lower(MetalcoMisCategory.main_category) == main_category.lower(),
            sqlfunc.lower(MetalcoMisCategory.sub_category) == sub_category.lower(),
            MetalcoMisCategory.id != row.id,
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=400, detail="Category combination already exists.")

    old_main = row.main_category
    old_sub = row.sub_category
    old_stmt = row.statement_type

    row.statement_type = payload.statement_type
    row.main_category = main_category
    row.sub_category = sub_category
    row.is_active = bool(payload.is_active)

    if (
        _normalize_key(old_main) != _normalize_key(main_category)
        or _normalize_key(old_sub) != _normalize_key(sub_category)
        or _normalize_key(old_stmt) != _normalize_key(payload.statement_type)
    ):
        structure_rows = (
            db.query(MetalcoMisStructureItem)
            .filter(
                MetalcoMisStructureItem.company_id == row.company_id,
                MetalcoMisStructureItem.statement_type == old_stmt,
                sqlfunc.lower(MetalcoMisStructureItem.main_category) == old_main.lower(),
                sqlfunc.lower(MetalcoMisStructureItem.sub_category) == old_sub.lower(),
                MetalcoMisStructureItem.is_active == True,
            )
            .all()
        )
        for structure_row in structure_rows:
            structure_row.statement_type = payload.statement_type
            structure_row.main_category = main_category
            structure_row.sub_category = sub_category

    db.commit()
    db.refresh(row)
    return MetalcoMisCategoryOut.model_validate(row).model_dump()


@router.delete("/categories/{category_id}")
def delete_category(
    category_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = db.query(MetalcoMisCategory).filter(MetalcoMisCategory.id == category_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Category row not found.")

    row.is_active = False
    db.query(MetalcoMisStructureItem).filter(
        MetalcoMisStructureItem.company_id == row.company_id,
        MetalcoMisStructureItem.statement_type == row.statement_type,
        sqlfunc.lower(MetalcoMisStructureItem.main_category) == row.main_category.lower(),
        sqlfunc.lower(MetalcoMisStructureItem.sub_category) == row.sub_category.lower(),
    ).update({"is_active": False}, synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/structure")
def list_structure(
    company_id: int,
    statement_type: Optional[Literal["profit_loss", "balance_sheet"]] = None,
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    q = db.query(MetalcoMisStructureItem).filter(MetalcoMisStructureItem.company_id == company_id)
    if statement_type:
        q = q.filter(MetalcoMisStructureItem.statement_type == statement_type)
    if not include_inactive:
        q = q.filter(MetalcoMisStructureItem.is_active == True)
    rows = (
        q.order_by(
            MetalcoMisStructureItem.statement_type.asc(),
            MetalcoMisStructureItem.display_order.asc(),
            sqlfunc.lower(MetalcoMisStructureItem.main_category),
            sqlfunc.lower(MetalcoMisStructureItem.sub_category),
            MetalcoMisStructureItem.id.asc(),
        )
        .all()
    )
    return [MetalcoMisStructureOut.model_validate(row).model_dump() for row in rows]


def _category_exists(
    db: Session,
    *,
    company_id: int,
    statement_type: str,
    main_category: str,
    sub_category: str,
) -> bool:
    return bool(
        db.query(MetalcoMisCategory.id)
        .filter(
            MetalcoMisCategory.company_id == company_id,
            MetalcoMisCategory.statement_type == statement_type,
            sqlfunc.lower(MetalcoMisCategory.main_category) == main_category.lower(),
            sqlfunc.lower(MetalcoMisCategory.sub_category) == sub_category.lower(),
            MetalcoMisCategory.is_active == True,
        )
        .first()
    )


@router.post("/structure")
def create_structure_item(
    company_id: int,
    payload: MetalcoMisStructureIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, company_id)
    main_category = payload.main_category.strip()
    sub_category = payload.sub_category.strip()
    if not _category_exists(
        db,
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
    ):
        raise HTTPException(
            status_code=400,
            detail="Category does not exist in active category list for selected statement type.",
        )

    identifier = _resolve_structure_identifier(
        db,
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        preferred_identifier=payload.identifier,
    )
    row = MetalcoMisStructureItem(
        company_id=company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        identifier=identifier,
        display_order=int(payload.display_order or 0),
        is_active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return MetalcoMisStructureOut.model_validate(row).model_dump()


@router.put("/structure/{structure_id}")
def update_structure_item(
    structure_id: int,
    payload: MetalcoMisStructureIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = db.query(MetalcoMisStructureItem).filter(MetalcoMisStructureItem.id == structure_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Structure row not found.")

    main_category = payload.main_category.strip()
    sub_category = payload.sub_category.strip()
    if not _category_exists(
        db,
        company_id=row.company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
    ):
        raise HTTPException(
            status_code=400,
            detail="Category does not exist in active category list for selected statement type.",
        )

    identifier = _resolve_structure_identifier(
        db,
        company_id=row.company_id,
        statement_type=payload.statement_type,
        main_category=main_category,
        sub_category=sub_category,
        preferred_identifier=payload.identifier or row.identifier,
        exclude_id=row.id,
    )
    row.statement_type = payload.statement_type
    row.main_category = main_category
    row.sub_category = sub_category
    row.identifier = identifier
    row.display_order = int(payload.display_order or 0)
    row.is_active = True
    db.commit()
    db.refresh(row)
    return MetalcoMisStructureOut.model_validate(row).model_dump()


@router.delete("/structure/{structure_id}")
def delete_structure_item(
    structure_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    row = db.query(MetalcoMisStructureItem).filter(MetalcoMisStructureItem.id == structure_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Structure row not found.")
    row.is_active = False
    identifier_key = _normalize_key(row.identifier)
    db.query(MetalcoMisCostCentreMapping).filter(
        MetalcoMisCostCentreMapping.company_id == row.company_id,
        sqlfunc.lower(MetalcoMisCostCentreMapping.identifier) == identifier_key,
    ).delete(synchronize_session=False)
    db.query(MetalcoMisVoucherTypeMapping).filter(
        MetalcoMisVoucherTypeMapping.company_id == row.company_id,
        sqlfunc.lower(MetalcoMisVoucherTypeMapping.identifier) == identifier_key,
    ).delete(synchronize_session=False)
    db.query(MetalcoMisLedgerMapping).filter(
        MetalcoMisLedgerMapping.company_id == row.company_id,
        sqlfunc.lower(MetalcoMisLedgerMapping.identifier) == identifier_key,
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/mappings/cost-centres")
def list_cost_centre_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(MetalcoMisCostCentreMapping)
        .filter(MetalcoMisCostCentreMapping.company_id == company_id)
        .order_by(sqlfunc.lower(MetalcoMisCostCentreMapping.cost_centre_name), MetalcoMisCostCentreMapping.id.asc())
        .all()
    )
    return [MetalcoMisCostCentreMappingOut.model_validate(row).model_dump() for row in rows]


@router.put("/mappings/cost-centres/bulk")
def replace_cost_centre_mappings(
    payload: CostCentreMappingBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    valid_identifiers = _valid_structure_identifiers(db, payload.company_id)
    if not valid_identifiers:
        raise HTTPException(status_code=400, detail="No active MIS structure identifiers available for mapping.")
    valid_names = _valid_cost_centre_names(db, payload.company_id)
    if not valid_names:
        raise HTTPException(status_code=400, detail="No Metalco MIS cost centres available. Fetch masters first.")

    seen_names: set[str] = set()
    rows_to_save: list[CostCentreMappingIn] = []
    invalid_names: set[str] = set()
    invalid_identifiers: set[str] = set()
    for row in payload.rows:
        name = row.cost_centre_name.strip()
        identifier = row.identifier.strip()
        key = _normalize_key(name)
        if not key or key in seen_names:
            continue
        seen_names.add(key)
        if key not in valid_names:
            invalid_names.add(name)
            continue
        if _normalize_key(identifier) not in valid_identifiers:
            invalid_identifiers.add(identifier)
            continue
        rows_to_save.append(CostCentreMappingIn(cost_centre_name=name, identifier=identifier))

    if invalid_names:
        raise HTTPException(status_code=400, detail=f"Invalid cost centre(s): {sorted(invalid_names)}")
    if invalid_identifiers:
        raise HTTPException(status_code=400, detail=f"Invalid identifier(s): {sorted(invalid_identifiers)}")

    db.query(MetalcoMisCostCentreMapping).filter(
        MetalcoMisCostCentreMapping.company_id == payload.company_id
    ).delete(synchronize_session=False)
    if rows_to_save:
        db.bulk_save_objects(
            [
                MetalcoMisCostCentreMapping(
                    company_id=payload.company_id,
                    cost_centre_name=row.cost_centre_name,
                    identifier=row.identifier,
                )
                for row in rows_to_save
            ]
        )
    db.commit()
    return {"ok": True, "count": len(rows_to_save)}


@router.get("/mappings/voucher-types")
def list_voucher_type_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    branch_name_by_id = _active_branch_name_by_id(db, company_id)
    rows = (
        db.query(MetalcoMisVoucherTypeMapping)
        .filter(MetalcoMisVoucherTypeMapping.company_id == company_id)
        .order_by(sqlfunc.lower(MetalcoMisVoucherTypeMapping.voucher_type_name), MetalcoMisVoucherTypeMapping.id.asc())
        .all()
    )
    out: list[dict[str, Any]] = []
    for row in rows:
        branch_id = _decode_branch_mapping_identifier(row.identifier)
        out.append(
            {
                "id": int(row.id),
                "company_id": int(row.company_id),
                "voucher_type_name": row.voucher_type_name,
                "branch_id": branch_id,
                "branch_name": branch_name_by_id.get(branch_id) if branch_id else None,
                "identifier": row.identifier,
                "updated_at": row.updated_at,
            }
        )
    return out


@router.put("/mappings/voucher-types/bulk")
def replace_voucher_type_mappings(
    payload: VoucherTypeMappingBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    valid_names = _valid_voucher_type_names(db, payload.company_id)
    if not valid_names:
        raise HTTPException(status_code=400, detail="No Metalco MIS voucher types available. Fetch masters first.")
    valid_branches = _active_branch_name_by_id(db, payload.company_id)
    if not valid_branches:
        raise HTTPException(status_code=400, detail="No active branches found for selected entity.")

    seen_names: set[str] = set()
    rows_to_save: list[VoucherTypeMappingIn] = []
    invalid_names: set[str] = set()
    invalid_branches: set[int] = set()
    for row in payload.rows:
        name = row.voucher_type_name.strip()
        branch_id = int(row.branch_id or 0)
        key = _normalize_key(name)
        if not key or key in seen_names:
            continue
        seen_names.add(key)
        if key not in valid_names:
            invalid_names.add(name)
            continue
        if branch_id not in valid_branches:
            invalid_branches.add(branch_id)
            continue
        rows_to_save.append(VoucherTypeMappingIn(voucher_type_name=name, branch_id=branch_id))

    if invalid_names:
        raise HTTPException(status_code=400, detail=f"Invalid voucher type(s): {sorted(invalid_names)}")
    if invalid_branches:
        raise HTTPException(status_code=400, detail=f"Invalid branch id(s): {sorted(invalid_branches)}")

    db.query(MetalcoMisVoucherTypeMapping).filter(
        MetalcoMisVoucherTypeMapping.company_id == payload.company_id
    ).delete(synchronize_session=False)
    if rows_to_save:
        db.bulk_save_objects(
            [
                MetalcoMisVoucherTypeMapping(
                    company_id=payload.company_id,
                    voucher_type_name=row.voucher_type_name,
                    identifier=_encode_branch_mapping_identifier(row.branch_id),
                )
                for row in rows_to_save
            ]
        )
    db.commit()
    return {"ok": True, "count": len(rows_to_save)}


@router.get("/mappings/ledgers")
def list_ledger_mappings(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    rows = (
        db.query(MetalcoMisLedgerMapping)
        .filter(MetalcoMisLedgerMapping.company_id == company_id)
        .order_by(sqlfunc.lower(MetalcoMisLedgerMapping.ledger_name), MetalcoMisLedgerMapping.id.asc())
        .all()
    )
    return [MetalcoMisLedgerMappingOut.model_validate(row).model_dump() for row in rows]


@router.put("/mappings/ledgers/bulk")
def replace_ledger_mappings(
    payload: LedgerMappingBulkIn,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator")),
):
    _ensure_company_exists(db, payload.company_id)
    valid_identifiers = _valid_structure_identifiers(db, payload.company_id)
    if not valid_identifiers:
        raise HTTPException(status_code=400, detail="No active MIS structure identifiers available for mapping.")
    valid_names = _valid_ledger_names(db, payload.company_id)
    if not valid_names:
        raise HTTPException(status_code=400, detail="No Metalco MIS ledgers available. Fetch masters first.")

    seen_names: set[str] = set()
    rows_to_save: list[LedgerMappingIn] = []
    invalid_names: set[str] = set()
    invalid_identifiers: set[str] = set()
    for row in payload.rows:
        name = row.ledger_name.strip()
        identifier = row.identifier.strip()
        key = _normalize_key(name)
        if not key or key in seen_names:
            continue
        seen_names.add(key)
        if key not in valid_names:
            invalid_names.add(name)
            continue
        if _normalize_key(identifier) not in valid_identifiers:
            invalid_identifiers.add(identifier)
            continue
        rows_to_save.append(LedgerMappingIn(ledger_name=name, identifier=identifier))

    if invalid_names:
        raise HTTPException(status_code=400, detail=f"Invalid ledger(s): {sorted(invalid_names)}")
    if invalid_identifiers:
        raise HTTPException(status_code=400, detail=f"Invalid identifier(s): {sorted(invalid_identifiers)}")

    db.query(MetalcoMisLedgerMapping).filter(
        MetalcoMisLedgerMapping.company_id == payload.company_id
    ).delete(synchronize_session=False)
    if rows_to_save:
        db.bulk_save_objects(
            [
                MetalcoMisLedgerMapping(
                    company_id=payload.company_id,
                    ledger_name=row.ledger_name,
                    identifier=row.identifier,
                )
                for row in rows_to_save
            ]
        )
    db.commit()
    return {"ok": True, "count": len(rows_to_save)}


@router.get("/reports/run")
def run_branch_operational_report(
    company_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    _ensure_company_exists(db, company_id)
    branch_name_by_id: dict[int, str] = {}
    branch_rows = (
        db.query(EntityBranch.id, EntityBranch.branch_name)
        .filter(EntityBranch.entity_id == company_id)
        .all()
    )
    for branch_id, branch_name in branch_rows:
        if branch_id is None:
            continue
        branch_name_by_id[int(branch_id)] = str(branch_name or "").strip() or f"Branch {int(branch_id)}"

    mapped_branch_by_voucher_type: dict[str, str] = {}
    voucher_mappings = (
        db.query(MetalcoMisVoucherTypeMapping.voucher_type_name, MetalcoMisVoucherTypeMapping.identifier)
        .filter(MetalcoMisVoucherTypeMapping.company_id == company_id)
        .all()
    )
    for voucher_type_name, identifier in voucher_mappings:
        key = _normalize_key(voucher_type_name)
        if not key:
            continue
        branch_id = _decode_branch_mapping_identifier(identifier)
        if not branch_id:
            continue
        mapped_branch_by_voucher_type[key] = branch_name_by_id.get(branch_id, f"Branch {branch_id}")

    tx_rows = (
        db.query(
            MetalcoMisTransaction.voucher_date,
            MetalcoMisTransaction.voucher_type,
            MetalcoMisTransaction.ledger_name,
            MetalcoMisTransaction.ledger_group,
            MetalcoMisTransaction.party_name,
            MetalcoMisTransaction.narration,
            MetalcoMisTransaction.dr_amount,
            MetalcoMisTransaction.cr_amount,
            MetalcoMisTransaction.branch_name,
        )
        .filter(MetalcoMisTransaction.company_id == company_id)
        .order_by(MetalcoMisTransaction.voucher_date.asc(), MetalcoMisTransaction.id.asc())
        .all()
    )

    if not tx_rows:
        return {
            "company_id": company_id,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "status": "empty",
            "report_name": "branch_operational_mis",
            "message": "No copied transactions available. Fetch transactions first.",
            "months": [],
            "branches": [],
            "totals": {
                "transaction_rows": 0,
                "branch_count": 0,
                "month_count": 0,
                "mapped_voucher_types": len(mapped_branch_by_voucher_type),
                "unmapped_voucher_rows": 0,
            },
            "notes": ["Fetch and copy transactions from connectors before running reports."],
        }

    month_keys: set[str] = set()
    branch_names: set[str] = set()
    unmapped_voucher_rows = 0
    bucket_by_branch_month: dict[tuple[str, str], dict[str, float]] = {}

    def _bucket(branch_name: str, month_key_value: str) -> dict[str, float]:
        key = (branch_name, month_key_value)
        if key in bucket_by_branch_month:
            return bucket_by_branch_month[key]
        out = {
            "sales": 0.0,
            "purchases": 0.0,
            "collections": 0.0,
            "payments": 0.0,
            "interest_cost": 0.0,
            "stock_net": 0.0,
            "debtor_net": 0.0,
            "payables_net": 0.0,
            "asset_others_net": 0.0,
            "liability_others_net": 0.0,
            "total_dr": 0.0,
            "total_cr": 0.0,
        }
        bucket_by_branch_month[key] = out
        return out

    for row in tx_rows:
        if not isinstance(row.voucher_date, date):
            continue
        voucher_type = str(row.voucher_type or "").strip()
        voucher_type_key = _normalize_key(voucher_type)

        mapped_branch_name = mapped_branch_by_voucher_type.get(voucher_type_key)
        fallback_branch_name = str(row.branch_name or "").strip()
        if mapped_branch_name:
            branch_name = mapped_branch_name
        elif fallback_branch_name:
            branch_name = fallback_branch_name
            unmapped_voucher_rows += 1
        else:
            branch_name = "Unmapped"
            unmapped_voucher_rows += 1

        month_key_value = _month_key(row.voucher_date)
        month_keys.add(month_key_value)
        branch_names.add(branch_name)

        dr_amount = _to_float(row.dr_amount)
        cr_amount = _to_float(row.cr_amount)
        ledger_name = str(row.ledger_name or "")
        ledger_group = str(row.ledger_group or "")
        party_name = str(row.party_name or "")
        narration = str(row.narration or "")

        voucher_text = _normalize_key(voucher_type)
        ledger_text = _normalize_key(f"{ledger_name} {ledger_group}")
        full_text = _normalize_key(f"{voucher_type} {ledger_name} {ledger_group} {party_name} {narration}")
        out = _bucket(branch_name, month_key_value)

        is_sales = _contains_any(voucher_text, SALES_KEYWORDS) or _contains_any(ledger_text, SALES_KEYWORDS)
        is_purchases = _contains_any(voucher_text, PURCHASE_KEYWORDS) or _contains_any(ledger_text, PURCHASE_KEYWORDS)
        is_collection = _contains_any(voucher_text, COLLECTION_KEYWORDS)
        is_payment = _contains_any(voucher_text, PAYMENT_KEYWORDS)
        is_interest = _contains_any(full_text, INTEREST_KEYWORDS)
        is_stock = _contains_any(ledger_text, STOCK_KEYWORDS)
        is_debtor = _contains_any(ledger_text, DEBTOR_KEYWORDS)
        is_payable = _contains_any(ledger_text, PAYABLE_KEYWORDS)
        is_asset = _contains_any(ledger_text, ASSET_KEYWORDS)
        is_liability = _contains_any(ledger_text, LIABILITY_KEYWORDS)

        if is_sales:
            out["sales"] += cr_amount
        if is_purchases:
            out["purchases"] += dr_amount
        if is_collection:
            out["collections"] += dr_amount
        if is_payment:
            out["payments"] += cr_amount
        if is_interest:
            out["interest_cost"] += dr_amount
        if is_stock:
            out["stock_net"] += dr_amount - cr_amount
        if is_debtor:
            out["debtor_net"] += dr_amount - cr_amount
        if is_payable:
            out["payables_net"] += cr_amount - dr_amount
        if is_asset and not is_stock and not is_debtor:
            out["asset_others_net"] += dr_amount - cr_amount
        if is_liability and not is_payable:
            out["liability_others_net"] += cr_amount - dr_amount

        out["total_dr"] += dr_amount
        out["total_cr"] += cr_amount

    ordered_month_keys = sorted(month_keys)
    ordered_branches = sorted(branch_names, key=lambda value: value.lower())
    months_out = [{"key": key, "label": _month_label(key)} for key in ordered_month_keys]

    branches_out: list[dict[str, Any]] = []
    for branch_name in ordered_branches:
        block_a: dict[str, dict[str, float]] = {metric_key: {} for metric_key in BLOCK_A_METRIC_KEYS}
        block_b_equity_liabilities: dict[str, dict[str, float]] = {
            metric_key: {} for metric_key in BLOCK_B_EQUITY_LIAB_KEYS
        }
        block_b_assets: dict[str, dict[str, float]] = {metric_key: {} for metric_key in BLOCK_B_ASSET_KEYS}

        for month_key_value in ordered_month_keys:
            bucket = bucket_by_branch_month.get((branch_name, month_key_value))
            if bucket is None:
                sales = 0.0
                purchases = 0.0
                collections = 0.0
                payments = 0.0
                interest_cost = 0.0
                closing_stock = 0.0
                debtors = 0.0
                payables = 0.0
                assets_others = 0.0
                liab_others = 0.0
                branch_balance = 0.0
            else:
                sales = _to_float(bucket["sales"])
                purchases = _to_float(bucket["purchases"])
                collections = _to_float(bucket["collections"])
                payments = _to_float(bucket["payments"])
                interest_cost = _to_float(bucket["interest_cost"])
                closing_stock = max(_to_float(bucket["stock_net"]), 0.0)
                debtors = max(_to_float(bucket["debtor_net"]), 0.0)
                payables = max(_to_float(bucket["payables_net"]), 0.0)
                assets_others = max(_to_float(bucket["asset_others_net"]), 0.0)
                liab_others = max(_to_float(bucket["liability_others_net"]), 0.0)
                branch_balance = _to_float(bucket["total_dr"]) - _to_float(bucket["total_cr"])

            gross_profit = sales - purchases
            profit_loss = gross_profit - interest_cost
            days = _days_in_month(month_key_value)
            inventory_days = ((closing_stock / purchases) * days) if purchases > 0 else 0.0
            debtor_days = ((debtors / sales) * days) if sales > 0 else 0.0

            block_a["sales"][month_key_value] = _round2(sales)
            block_a["purchases"][month_key_value] = _round2(purchases)
            block_a["gross_profit"][month_key_value] = _round2(gross_profit)
            block_a["collections"][month_key_value] = _round2(collections)
            block_a["payments"][month_key_value] = _round2(payments)
            block_a["interest_cost"][month_key_value] = _round2(interest_cost)
            block_a["closing_stock"][month_key_value] = _round2(closing_stock)
            block_a["inventory_days"][month_key_value] = _round2(inventory_days)
            block_a["debtor_days"][month_key_value] = _round2(debtor_days)

            block_b_equity_liabilities["profit_loss"][month_key_value] = _round2(profit_loss)
            block_b_equity_liabilities["branch_balance"][month_key_value] = _round2(branch_balance)
            block_b_equity_liabilities["payables"][month_key_value] = _round2(payables)
            block_b_equity_liabilities["others"][month_key_value] = _round2(liab_others)

            block_b_assets["stock"][month_key_value] = _round2(closing_stock)
            block_b_assets["debtors"][month_key_value] = _round2(debtors)
            block_b_assets["others"][month_key_value] = _round2(assets_others)

        branches_out.append(
            {
                "branch_name": branch_name,
                "block_a": block_a,
                "block_b": {
                    "equity_liabilities": block_b_equity_liabilities,
                    "assets": block_b_assets,
                },
            }
        )

    notes: list[str] = []
    if not mapped_branch_by_voucher_type:
        notes.append("No voucher type to branch mappings found. Fallback branch from copied transactions is used.")
    elif unmapped_voucher_rows > 0:
        notes.append(
            f"{unmapped_voucher_rows} transaction row(s) did not match voucher-type mapping and used fallback branch."
        )

    return {
        "company_id": company_id,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "ready",
        "report_name": "branch_operational_mis",
        "message": "Branch-level operational MIS generated from copied transactions.",
        "months": months_out,
        "branches": branches_out,
        "totals": {
            "transaction_rows": len(tx_rows),
            "branch_count": len(branches_out),
            "month_count": len(months_out),
            "mapped_voucher_types": len(mapped_branch_by_voucher_type),
            "unmapped_voucher_rows": unmapped_voucher_rows,
        },
        "notes": notes,
    }
