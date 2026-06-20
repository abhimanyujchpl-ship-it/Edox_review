"""Financials API â€” CRUD for financial statements, notes, and annexures.

Includes:
  - Seed endpoint for default Schedule III template
  - Compute endpoint to auto-populate from Tally data
  - Mapping preview for Tally group â†’ Schedule III
"""

from datetime import date
import io
import re
from typing import Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.financial import (
    FinancialPeriod,
    FinancialLineItem,
    FinancialNote,
    FinancialAnnexure,
)
from app.models.masters import LedgerMaster
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin
from app.modules.finance_reporting.services.financial_engine import (
    DEFAULT_STANDARD,
    STANDARD_IND_AS,
    compute_financials,
    _compute_bs_totals,
    _compute_pl_totals,
    get_computation_preview,
    get_mapping_table,
    get_ledger_mapping_with_movements,
    compute_monthly,
    normalize_financial_standard,
)
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    FINANCIAL_BASIS_AS,
    FINANCIAL_BASIS_GENERAL_MIS,
    FINANCIAL_BASIS_IND_AS,
    basis_to_standard,
    normalize_financial_basis,
)
from app.modules.finance_reporting.services.mapping_storage import (
    get_custom_mapping_for_basis,
    set_custom_mapping_for_basis,
)
from app.modules.finance_reporting.services.notes_engine import (
    validate_notes as _validate_notes,
    get_note_accounting_policy,
    NOTE_TYPE_MAP,
)
from app.modules.finance_reporting.services.indas_engine import (
    IND_AS_BALANCE_SHEET,
    IND_AS_PROFIT_LOSS,
    IND_AS_CASH_FLOW,
    IND_AS_DEFAULT_NOTES,
)
from app.modules.finance_reporting.services.statement_config import (
    IND_AS_BALANCE_SHEET_V2,
    IND_AS_PROFIT_LOSS_V2,
    IND_AS_CASH_FLOW_V2,
    IND_AS_CHANGES_IN_EQUITY_V2,
    NOTES_CONFIG,
    NOTE_STATEMENT_MAP,
    get_statement_templates,
)

router = APIRouter(prefix="/api/financials", tags=["Financials"])

_PERIOD_STATUS_DRAFT = "draft"
_PERIOD_STATUS_IN_REVIEW = "in_review"
_PERIOD_STATUS_APPROVED = "approved"
_PERIOD_STATUS_LOCKED = "locked"

_PERIOD_STATUS_TRANSITIONS: dict[str, set[str]] = {
    _PERIOD_STATUS_DRAFT: {_PERIOD_STATUS_IN_REVIEW},
    _PERIOD_STATUS_IN_REVIEW: {_PERIOD_STATUS_DRAFT, _PERIOD_STATUS_APPROVED},
    _PERIOD_STATUS_APPROVED: {_PERIOD_STATUS_IN_REVIEW, _PERIOD_STATUS_LOCKED},
    _PERIOD_STATUS_LOCKED: {_PERIOD_STATUS_APPROVED},
}


def _validate_financial_scope_filters(
    db: Session,
    *,
    period_id: int,
    branch_id: int | None,
    entity_gstin_id: int | None,
    entity_book_id: int | None,
) -> None:
    if branch_id is None and entity_gstin_id is None and entity_book_id is None:
        return
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(status_code=404, detail="Period not found")
    company_id = int(period.company_id)

    if branch_id is not None:
        branch = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
            .first()
        )
        if not branch:
            raise HTTPException(status_code=400, detail="branch_id does not belong to selected entity")
    if entity_gstin_id is not None:
        gstin = (
            db.query(EntityGstin.id)
            .filter(EntityGstin.id == entity_gstin_id, EntityGstin.entity_id == company_id)
            .first()
        )
        if not gstin:
            raise HTTPException(status_code=400, detail="entity_gstin_id does not belong to selected entity")
    if entity_book_id is not None:
        book = (
            db.query(EntityBook.id)
            .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
            .first()
        )
        if not book:
            raise HTTPException(status_code=400, detail="entity_book_id does not belong to selected entity")


def _refresh_statement_totals(
    db: Session,
    period_id: int,
    statement: Optional[str] = None,
    *,
    persist: bool = True,
) -> bool:
    """Recompute derived BS/P&L total rows from existing line item amounts."""
    q = db.query(FinancialLineItem).filter(FinancialLineItem.period_id == period_id)
    if statement in {"balance_sheet", "profit_loss"}:
        q = q.filter(FinancialLineItem.statement == statement)
    items = q.order_by(FinancialLineItem.statement, FinancialLineItem.display_order).all()
    if not items:
        return False

    before = {
        i.id: (float(i.current_amount or 0), float(i.previous_amount or 0))
        for i in items
        if i.is_total
    }
    _compute_pl_totals(items)
    _compute_bs_totals(items)
    changed = any(
        before.get(i.id) != (float(i.current_amount or 0), float(i.previous_amount or 0))
        for i in items
        if i.is_total
    )
    if changed and persist:
        db.commit()
    return changed


def _detect_period_standard(db: Session, period_id: int) -> str:
    notes = (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .order_by(FinancialNote.display_order)
        .limit(60)
        .all()
    )
    for note in notes:
        ident = ""
        if isinstance(note.extra, dict):
            ident = str(note.extra.get("note_identifier") or "")
        if not ident:
            ident = str(note.note_number or "")
        if ident.strip().upper().startswith("INDAS-"):
            return STANDARD_IND_AS
    return DEFAULT_STANDARD


def _line_item_template_id(item: FinancialLineItem) -> str:
    extra = item.extra if isinstance(item.extra, dict) else {}
    return str(extra.get("item_id") or "").strip()


def _line_item_match_key(item: FinancialLineItem) -> tuple[str, str, str, str, bool, bool]:
    return (
        str(item.statement or "").strip().lower(),
        str(item.section or "").strip().lower(),
        str(item.note_ref or "").strip(),
        str(item.label or "").strip().lower(),
        bool(item.is_total),
        bool(item.is_heading),
    )


def _apply_previous_period_comparatives(
    db: Session,
    period_id: int,
    *,
    standard: str = DEFAULT_STANDARD,
) -> dict[str, Any]:
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        return {"linked": False, "rows_copied": 0}
    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))

    current_items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order, FinancialLineItem.id)
        .all()
    )
    if not current_items:
        return {"linked": False, "rows_copied": 0}

    # Preferred source: explicit previous period date range configured on this period.
    if period.previous_start_date and period.previous_end_date:
        snapshot = compute_monthly(
            db,
            period_id,
            standard=standard,
            range_start=period.previous_start_date,
            range_end=period.previous_end_date,
            period_name="Previous Period",
        )

        row_buckets: dict[tuple[str, str, str, str, bool, bool], list[dict[str, Any]]] = {}
        for stmt in ("balance_sheet", "profit_loss", "cash_flow", "changes_in_equity"):
            for row in snapshot.get(stmt, []) or []:
                key = (
                    stmt,
                    str(row.get("section") or "").strip().lower(),
                    str(row.get("note_ref") or "").strip(),
                    str(row.get("label") or "").strip().lower(),
                    bool(row.get("is_total")),
                    bool(row.get("is_heading")),
                )
                row_buckets.setdefault(key, []).append(row)

        rows_copied = 0
        for item in current_items:
            bucket = row_buckets.get(_line_item_match_key(item), [])
            row = bucket.pop(0) if bucket else None
            amount = float(row.get("total") or 0.0) if row else 0.0
            if float(item.previous_amount or 0) != amount:
                item.previous_amount = amount
                rows_copied += 1

        _compute_pl_totals(current_items)
        _compute_bs_totals(current_items)
        return {
            "linked": True,
            "source": "date_range",
            "previous_period_id": int(period.previous_period_id) if period.previous_period_id else None,
            "previous_period_name": None,
            "previous_start_date": str(period.previous_start_date),
            "previous_end_date": str(period.previous_end_date),
            "rows_copied": rows_copied,
        }

    previous_period: Optional[FinancialPeriod] = None
    if period.previous_period_id:
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.id == period.previous_period_id,
                FinancialPeriod.company_id == period.company_id,
                FinancialPeriod.financial_basis == period_basis,
            )
            .first()
        )
    if (
        previous_period is None
        and period.previous_start_date
        and period.previous_end_date
    ):
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.company_id == period.company_id,
                FinancialPeriod.financial_basis == period_basis,
                FinancialPeriod.start_date == period.previous_start_date,
                FinancialPeriod.end_date == period.previous_end_date,
                FinancialPeriod.id != period.id,
            )
            .order_by(FinancialPeriod.id.desc())
            .first()
        )

    if not previous_period:
        return {"linked": False, "rows_copied": 0}
    previous_items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == previous_period.id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order, FinancialLineItem.id)
        .all()
    )

    if not current_items or not previous_items:
        return {
            "linked": True,
            "previous_period_id": previous_period.id,
            "previous_period_name": previous_period.name,
            "rows_copied": 0,
        }

    previous_by_template_id: dict[tuple[str, str], FinancialLineItem] = {}
    previous_by_key: dict[tuple[str, str, str, str, bool, bool], list[FinancialLineItem]] = {}
    for item in previous_items:
        template_id = _line_item_template_id(item)
        if template_id:
            previous_by_template_id[(str(item.statement or ""), template_id)] = item
        previous_by_key.setdefault(_line_item_match_key(item), []).append(item)

    rows_copied = 0
    for item in current_items:
        source: Optional[FinancialLineItem] = None
        template_id = _line_item_template_id(item)
        if template_id:
            source = previous_by_template_id.get((str(item.statement or ""), template_id))
        if source is None:
            bucket = previous_by_key.get(_line_item_match_key(item))
            if bucket:
                source = bucket.pop(0)
        amount = float(source.current_amount or 0) if source else 0.0
        if float(item.previous_amount or 0) != amount:
            item.previous_amount = amount
            rows_copied += 1

    _compute_pl_totals(current_items)
    _compute_bs_totals(current_items)

    return {
        "linked": True,
        "previous_period_id": previous_period.id,
        "previous_period_name": previous_period.name,
        "rows_copied": rows_copied,
    }


def _clear_previous_comparatives(db: Session, period_id: int) -> bool:
    items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .order_by(FinancialLineItem.statement, FinancialLineItem.display_order, FinancialLineItem.id)
        .all()
    )
    if not items:
        return False
    changed = False
    for item in items:
        if float(item.previous_amount or 0) != 0.0:
            item.previous_amount = 0.0
            changed = True
    if changed:
        _compute_pl_totals(items)
        _compute_bs_totals(items)
        db.commit()
    return changed


def _ensure_previous_comparatives(
    db: Session,
    period_id: int,
    *,
    force: bool = False,
) -> bool:
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        return False

    has_prev_link = bool(
        period.previous_period_id or (period.previous_start_date and period.previous_end_date)
    )
    if not has_prev_link:
        return _clear_previous_comparatives(db, period_id) if force else False

    items = (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id, FinancialLineItem.is_heading == False)
        .all()
    )
    if not items:
        return False

    if not force:
        has_current = any(abs(float(i.current_amount or 0)) > 0.0001 for i in items)
        has_previous = any(abs(float(i.previous_amount or 0)) > 0.0001 for i in items)
        if (not has_current) or has_previous:
            return False

    standard_key = _detect_period_standard(db, period_id)
    sync = _apply_previous_period_comparatives(db, period_id, standard=standard_key)
    if sync.get("linked") and int(sync.get("rows_copied") or 0) > 0:
        db.commit()
        return True
    return False


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# Pydantic schemas
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

class PeriodCreate(BaseModel):
    company_id: int
    financial_basis: str = DEFAULT_FINANCIAL_BASIS
    name: str
    start_date: date
    end_date: date
    previous_period_id: Optional[int] = None
    previous_start_date: Optional[date] = None
    previous_end_date: Optional[date] = None
    is_audited: bool = False

class PeriodOut(BaseModel):
    id: int
    company_id: int
    financial_basis: str
    name: str
    start_date: date
    end_date: date
    previous_period_id: Optional[int] = None
    previous_start_date: Optional[date] = None
    previous_end_date: Optional[date] = None
    previous_period_name: Optional[str] = None
    is_audited: bool
    status: str
    class Config:
        from_attributes = True


class PeriodUpdate(BaseModel):
    financial_basis: Optional[str] = None
    name: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    previous_period_id: Optional[int] = None
    previous_start_date: Optional[date] = None
    previous_end_date: Optional[date] = None
    is_audited: Optional[bool] = None


class PeriodStatusUpdate(BaseModel):
    status: str

class LineItemOut(BaseModel):
    id: int
    period_id: int
    statement: str
    section: str
    parent_id: Optional[int] = None
    label: str
    note_ref: Optional[str] = None
    current_amount: float = 0
    previous_amount: float = 0
    is_total: bool = False
    is_heading: bool = False
    display_order: int = 0
    is_editable: bool = True
    extra: Optional[dict] = None
    class Config:
        from_attributes = True

class LineItemUpdate(BaseModel):
    label: Optional[str] = None
    note_ref: Optional[str] = None
    current_amount: Optional[float] = None
    previous_amount: Optional[float] = None
    is_total: Optional[bool] = None
    is_heading: Optional[bool] = None
    display_order: Optional[int] = None

class LineItemCreate(BaseModel):
    period_id: int
    statement: str
    section: str
    parent_id: Optional[int] = None
    label: str
    note_ref: Optional[str] = None
    current_amount: float = 0
    previous_amount: float = 0
    is_total: bool = False
    is_heading: bool = False
    display_order: int = 0

class NoteOut(BaseModel):
    id: int
    period_id: int
    note_number: str
    title: str
    content_type: str
    text_content: Optional[str] = None
    table_data: Optional[list] = None
    display_order: int = 0
    note_type: Optional[str] = None
    statement_balance: Optional[float] = None
    is_auto_populated: bool = False
    extra: Optional[dict] = None
    class Config:
        from_attributes = True

class NoteCreate(BaseModel):
    period_id: int
    note_number: str
    title: str
    content_type: str = "text"
    text_content: Optional[str] = None
    table_data: Optional[list] = None
    display_order: int = 0
    extra: Optional[dict] = None

class NoteUpdate(BaseModel):
    note_number: Optional[str] = None
    title: Optional[str] = None
    content_type: Optional[str] = None
    text_content: Optional[str] = None
    table_data: Optional[list] = None
    display_order: Optional[int] = None
    note_type: Optional[str] = None
    statement_balance: Optional[float] = None
    is_auto_populated: Optional[bool] = None
    extra: Optional[dict] = None

class AnnexureOut(BaseModel):
    id: int
    period_id: int
    note_id: Optional[int] = None
    title: str
    columns: Optional[list] = None
    rows: Optional[list] = None
    display_order: int = 0
    class Config:
        from_attributes = True

class AnnexureCreate(BaseModel):
    period_id: int
    note_id: Optional[int] = None
    title: str
    columns: Optional[list] = None
    rows: Optional[list] = None
    display_order: int = 0

class AnnexureUpdate(BaseModel):
    title: Optional[str] = None
    note_id: Optional[int] = None
    columns: Optional[list] = None
    rows: Optional[list] = None
    display_order: Optional[int] = None


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Financial Periods â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

@router.get("/periods", response_model=List[PeriodOut])
def list_periods(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    periods = (
        db.query(FinancialPeriod)
        .filter(
            FinancialPeriod.company_id == company_id,
            FinancialPeriod.financial_basis == basis_key,
        )
        .order_by(FinancialPeriod.start_date.desc(), FinancialPeriod.id.desc())
        .all()
    )
    by_id = {int(p.id): p for p in periods}
    for period in periods:
        prev_id = int(period.previous_period_id) if period.previous_period_id is not None else None
        prev = by_id.get(prev_id) if prev_id is not None else None
        if prev:
            setattr(period, "previous_period_name", prev.name)
        elif period.previous_start_date and period.previous_end_date:
            setattr(
                period,
                "previous_period_name",
                f"{period.previous_start_date} to {period.previous_end_date}",
            )
        else:
            setattr(period, "previous_period_name", None)
        if prev and period.previous_start_date is None:
            period.previous_start_date = prev.start_date
        if prev and period.previous_end_date is None:
            period.previous_end_date = prev.end_date
    return periods


@router.post("/periods", response_model=PeriodOut)
def create_period(
    req: PeriodCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if req.start_date > req.end_date:
        raise HTTPException(400, "Start date cannot be after end date.")

    try:
        basis_key = normalize_financial_basis(req.financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    payload = req.model_dump()
    payload["financial_basis"] = basis_key
    previous_period: Optional[FinancialPeriod] = None
    has_prev_start = req.previous_start_date is not None
    has_prev_end = req.previous_end_date is not None
    if has_prev_start != has_prev_end:
        raise HTTPException(400, "Provide both previous period start date and end date.")
    if req.previous_start_date and req.previous_end_date:
        if req.previous_start_date > req.previous_end_date:
            raise HTTPException(400, "Previous period start date cannot be after end date.")
        if req.previous_end_date >= req.start_date:
            raise HTTPException(
                400,
                "Previous period end date must be earlier than the new period start date.",
            )

    previous_period_id = req.previous_period_id
    if previous_period_id is not None:
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.id == previous_period_id,
                FinancialPeriod.financial_basis == basis_key,
            )
            .first()
        )
        if previous_period is None:
            raise HTTPException(400, "Selected previous period does not exist.")
        if previous_period.company_id != req.company_id:
            raise HTTPException(400, "Previous period must belong to the same company.")
        if previous_period.end_date >= req.start_date:
            raise HTTPException(
                400,
                "Previous period end date must be earlier than the new period start date.",
            )
        if req.previous_start_date and req.previous_end_date:
            if (
                previous_period.start_date != req.previous_start_date
                or previous_period.end_date != req.previous_end_date
            ):
                raise HTTPException(
                    400,
                    "Selected previous period does not match previous start/end dates.",
                )
        if not req.previous_start_date and not req.previous_end_date:
            payload["previous_start_date"] = previous_period.start_date
            payload["previous_end_date"] = previous_period.end_date

    if previous_period is None and req.previous_start_date and req.previous_end_date:
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.company_id == req.company_id,
                FinancialPeriod.financial_basis == basis_key,
                FinancialPeriod.start_date == req.previous_start_date,
                FinancialPeriod.end_date == req.previous_end_date,
            )
            .order_by(FinancialPeriod.id.desc())
            .first()
        )

    if previous_period is not None:
        payload["previous_period_id"] = int(previous_period.id)
        payload["previous_start_date"] = payload.get("previous_start_date") or previous_period.start_date
        payload["previous_end_date"] = payload.get("previous_end_date") or previous_period.end_date

    period = FinancialPeriod(**payload)
    db.add(period)
    db.commit()
    db.refresh(period)
    if period.previous_period_id:
        previous_name = (
            db.query(FinancialPeriod.name)
            .filter(FinancialPeriod.id == period.previous_period_id)
            .scalar()
        )
        setattr(period, "previous_period_name", previous_name)
    return period


@router.put("/periods/{period_id}", response_model=PeriodOut)
def update_period(
    period_id: int,
    req: PeriodUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")
    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))

    payload = req.model_dump(exclude_unset=True)
    if "financial_basis" in payload and payload.get("financial_basis") is not None:
        try:
            requested_basis = normalize_financial_basis(payload.get("financial_basis"))
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        if requested_basis != period_basis:
            raise HTTPException(400, "financial_basis cannot be changed for an existing period.")

    name = payload.get("name", period.name)
    start_date_val = payload.get("start_date", period.start_date)
    end_date_val = payload.get("end_date", period.end_date)
    if start_date_val > end_date_val:
        raise HTTPException(400, "Start date cannot be after end date.")

    has_prev_start_field = "previous_start_date" in payload
    has_prev_end_field = "previous_end_date" in payload
    prev_start_val = payload.get("previous_start_date", period.previous_start_date)
    prev_end_val = payload.get("previous_end_date", period.previous_end_date)
    if has_prev_start_field != has_prev_end_field:
        raise HTTPException(400, "Provide both previous period start date and end date.")
    if (prev_start_val is None) != (prev_end_val is None):
        raise HTTPException(400, "Provide both previous period start date and end date.")
    if prev_start_val and prev_end_val:
        if prev_start_val > prev_end_val:
            raise HTTPException(400, "Previous period start date cannot be after end date.")
        if prev_end_val >= start_date_val:
            raise HTTPException(
                400,
                "Previous period end date must be earlier than the current period start date.",
            )

    previous_period: Optional[FinancialPeriod] = None
    previous_period_id = payload.get("previous_period_id", period.previous_period_id)
    if (
        has_prev_start_field
        and has_prev_end_field
        and prev_start_val is None
        and prev_end_val is None
        and "previous_period_id" not in payload
    ):
        previous_period_id = None
    if previous_period_id is not None:
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.id == previous_period_id,
                FinancialPeriod.financial_basis == period_basis,
            )
            .first()
        )
        if previous_period is None:
            raise HTTPException(400, "Selected previous period does not exist.")
        if previous_period.company_id != period.company_id:
            raise HTTPException(400, "Previous period must belong to the same company.")
        if previous_period.id == period.id:
            raise HTTPException(400, "A period cannot be linked to itself as previous period.")
        if previous_period.end_date >= start_date_val:
            raise HTTPException(
                400,
                "Previous period end date must be earlier than the current period start date.",
            )
        if prev_start_val and prev_end_val:
            if (
                previous_period.start_date != prev_start_val
                or previous_period.end_date != prev_end_val
            ):
                raise HTTPException(
                    400,
                    "Selected previous period does not match previous start/end dates.",
                )
        else:
            prev_start_val = previous_period.start_date
            prev_end_val = previous_period.end_date
    elif prev_start_val and prev_end_val:
        previous_period = (
            db.query(FinancialPeriod)
            .filter(
                FinancialPeriod.company_id == period.company_id,
                FinancialPeriod.financial_basis == period_basis,
                FinancialPeriod.start_date == prev_start_val,
                FinancialPeriod.end_date == prev_end_val,
                FinancialPeriod.id != period.id,
            )
            .order_by(FinancialPeriod.id.desc())
            .first()
        )

    period.name = name
    period.start_date = start_date_val
    period.end_date = end_date_val
    period.previous_start_date = prev_start_val
    period.previous_end_date = prev_end_val
    period.previous_period_id = int(previous_period.id) if previous_period else None

    if "is_audited" in payload:
        period.is_audited = bool(payload["is_audited"])

    db.commit()
    db.refresh(period)
    _ensure_previous_comparatives(db, period.id, force=True)
    db.refresh(period)
    if period.previous_period_id:
        previous_name = (
            db.query(FinancialPeriod.name)
            .filter(FinancialPeriod.id == period.previous_period_id)
            .scalar()
        )
        setattr(period, "previous_period_name", previous_name)
    elif period.previous_start_date and period.previous_end_date:
        setattr(period, "previous_period_name", f"{period.previous_start_date} to {period.previous_end_date}")
    else:
        setattr(period, "previous_period_name", None)
    return period


@router.put("/periods/{period_id}/status", response_model=PeriodOut)
def update_period_status(
    period_id: int,
    req: PeriodStatusUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")

    current_status = str(period.status or _PERIOD_STATUS_DRAFT).strip().lower()
    target_status = str(req.status or "").strip().lower()
    allowed_targets = _PERIOD_STATUS_TRANSITIONS.get(current_status, set())

    if target_status not in allowed_targets:
        raise HTTPException(400, f"Cannot transition period status from '{current_status}' to '{target_status}'.")

    requires_admin = target_status in {_PERIOD_STATUS_APPROVED, _PERIOD_STATUS_LOCKED} or current_status == _PERIOD_STATUS_LOCKED
    user_role = str(getattr(current_user, "role", "") or "").lower()
    if requires_admin and user_role not in {"admin", "super_admin"}:
        raise HTTPException(403, "Only admin users can approve/lock/unlock periods.")

    period.status = target_status
    db.commit()
    db.refresh(period)

    if period.previous_period_id:
        previous_name = (
            db.query(FinancialPeriod.name)
            .filter(FinancialPeriod.id == period.previous_period_id)
            .scalar()
        )
        setattr(period, "previous_period_name", previous_name)
    elif period.previous_start_date and period.previous_end_date:
        setattr(period, "previous_period_name", f"{period.previous_start_date} to {period.previous_end_date}")
    else:
        setattr(period, "previous_period_name", None)
    return period


@router.delete("/periods/{period_id}")
def delete_period(
    period_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")
    db.delete(period)
    db.commit()
    return {"detail": "Period deleted"}


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Line Items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

@router.get("/line-items", response_model=List[LineItemOut])
def list_line_items(
    period_id: int = Query(...),
    statement: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    _ensure_previous_comparatives(db, period_id, force=False)
    _refresh_statement_totals(db, period_id, statement, persist=True)
    q = db.query(FinancialLineItem).filter(FinancialLineItem.period_id == period_id)
    if statement:
        q = q.filter(FinancialLineItem.statement == statement)
    items = q.order_by(FinancialLineItem.display_order).all()

    # Backfill missing note refs for split rows that belong to a note heading.
    # This keeps legacy periods consistent without requiring a manual reseed.
    note_ref_fallback_by_item_id = {
        "bs_cl_fl_tp_msme": "17",
        "bs_cl_fl_tp_other": "17",
    }
    patched = False
    for item in items:
        if item.note_ref:
            continue
        extra = item.extra if isinstance(item.extra, dict) else {}
        item_id = str(extra.get("item_id") or "").strip()
        fallback = note_ref_fallback_by_item_id.get(item_id)
        if fallback:
            item.note_ref = fallback
            patched = True

    if patched:
        db.commit()
        for item in items:
            db.refresh(item)

    return items


@router.post("/line-items", response_model=LineItemOut)
def create_line_item(
    req: LineItemCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    item = FinancialLineItem(**req.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.put("/line-items/{item_id}", response_model=LineItemOut)
def update_line_item(
    item_id: int,
    req: LineItemUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    item = db.query(FinancialLineItem).filter(FinancialLineItem.id == item_id).first()
    if not item:
        raise HTTPException(404, "Line item not found")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(item, field, value)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/line-items/{item_id}")
def delete_line_item(
    item_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    item = db.query(FinancialLineItem).filter(FinancialLineItem.id == item_id).first()
    if not item:
        raise HTTPException(404, "Line item not found")
    db.delete(item)
    db.commit()
    return {"detail": "Deleted"}


@router.put("/line-items-bulk", response_model=List[LineItemOut])
def bulk_update_line_items(
    updates: List[dict],
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Bulk update multiple line items (for inline editing on the statement page)."""
    results = []
    for upd in updates:
        item_id = upd.get("id")
        if not item_id:
            continue
        item = db.query(FinancialLineItem).filter(FinancialLineItem.id == item_id).first()
        if not item:
            continue
        for field in ("label", "note_ref", "current_amount", "previous_amount", "is_total", "is_heading", "display_order"):
            if field in upd:
                setattr(item, field, upd[field])
        results.append(item)
    db.commit()
    for r in results:
        db.refresh(r)
    return results


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Notes to Accounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

@router.get("/notes", response_model=List[NoteOut])
def list_notes(
    period_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .order_by(FinancialNote.display_order, FinancialNote.note_number)
        .all()
    )


@router.post("/notes", response_model=NoteOut)
def create_note(
    req: NoteCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    note = FinancialNote(**req.model_dump())
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


@router.put("/notes/{note_id}", response_model=NoteOut)
def update_note(
    note_id: int,
    req: NoteUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    note = db.query(FinancialNote).filter(FinancialNote.id == note_id).first()
    if not note:
        raise HTTPException(404, "Note not found")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(note, field, value)
    db.commit()
    db.refresh(note)
    return note


@router.delete("/notes/{note_id}")
def delete_note(
    note_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    note = db.query(FinancialNote).filter(FinancialNote.id == note_id).first()
    if not note:
        raise HTTPException(404, "Note not found")
    db.delete(note)
    db.commit()
    return {"detail": "Note deleted"}


@router.get("/notes/{note_id}/policy")
def get_note_policy(
    note_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return the standard accounting policy text for a note (editable suggestion)."""
    note = db.query(FinancialNote).filter(FinancialNote.id == note_id).first()
    if not note:
        raise HTTPException(404, "Note not found")
    note_type = note.note_type or NOTE_TYPE_MAP.get(note.note_number)
    policy = get_note_accounting_policy(note_type)
    return {"note_id": note_id, "note_type": note_type, "policy_text": policy}


@router.get("/periods/{period_id}/notes-validation")
def validate_notes_endpoint(
    period_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Validate all note totals against their corresponding BS/PL line item amounts.

    Returns per-note match/mismatch status so the UI can show a balance indicator.
    Each result includes: note_number, title, note_total, statement_balance,
    difference, matches (bool), has_data (bool).
    """
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")
    return _validate_notes(db, period_id)


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Annexures â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

@router.get("/annexures", response_model=List[AnnexureOut])
def list_annexures(
    period_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return (
        db.query(FinancialAnnexure)
        .filter(FinancialAnnexure.period_id == period_id)
        .order_by(FinancialAnnexure.display_order)
        .all()
    )


@router.post("/annexures", response_model=AnnexureOut)
def create_annexure(
    req: AnnexureCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    ann = FinancialAnnexure(**req.model_dump())
    db.add(ann)
    db.commit()
    db.refresh(ann)
    return ann


@router.put("/annexures/{ann_id}", response_model=AnnexureOut)
def update_annexure(
    ann_id: int,
    req: AnnexureUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    ann = db.query(FinancialAnnexure).filter(FinancialAnnexure.id == ann_id).first()
    if not ann:
        raise HTTPException(404, "Annexure not found")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(ann, field, value)
    db.commit()
    db.refresh(ann)
    return ann


@router.delete("/annexures/{ann_id}")
def delete_annexure(
    ann_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    ann = db.query(FinancialAnnexure).filter(FinancialAnnexure.id == ann_id).first()
    if not ann:
        raise HTTPException(404, "Annexure not found")
    db.delete(ann)
    db.commit()
    return {"detail": "Annexure deleted"}


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Computation â€” Auto-populate from Tally data â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

def _needs_ind_as_face_upgrade(db: Session, period_id: int) -> bool:
    """Detect legacy/semi-generic Balance Sheet ordering for Ind AS periods.

    We consider the period legacy if Balance Sheet rows still place
    "EQUITY AND LIABILITIES" before "ASSETS". Division II face format requires
    assets first.
    """
    rows = (
        db.query(FinancialLineItem)
        .filter(
            FinancialLineItem.period_id == period_id,
            FinancialLineItem.statement == "balance_sheet",
        )
        .order_by(FinancialLineItem.display_order, FinancialLineItem.id)
        .all()
    )
    if len(rows) < 10:
        return False

    labels = [str(r.label or "").strip().upper() for r in rows]
    try:
        idx_assets = labels.index("ASSETS")
        idx_equity_liab = labels.index("EQUITY AND LIABILITIES")
    except ValueError:
        return False

    if idx_assets < idx_equity_liab:
        return False

    has_total_assets = any("TOTAL ASSETS" in l for l in labels)
    has_total_eq_liab = any("TOTAL EQUITY" in l and "LIABILIT" in l for l in labels)
    return has_total_assets and has_total_eq_liab


def _needs_ind_as_metadata_upgrade(db: Session, period_id: int) -> bool:
    """Detect missing V2 metadata for Ind AS templates (line item IDs + note format metadata)."""
    templates = _seed_templates_for_standard(STANDARD_IND_AS)
    v2_meta = templates.get("v2_metadata") or {}

    required_item_ids: set[str] = set()
    for statement in ("balance_sheet", "profit_loss", "cash_flow", "changes_in_equity"):
        for item in (v2_meta.get(statement) or []):
            required_item_ids.add(str(item[0]))

    rows = (
        db.query(FinancialLineItem)
        .filter(
            FinancialLineItem.period_id == period_id,
            FinancialLineItem.statement.in_(("balance_sheet", "profit_loss", "cash_flow", "changes_in_equity")),
        )
        .all()
    )
    if not rows:
        return True

    found_item_ids: set[str] = set()
    for row in rows:
        if isinstance(row.extra, dict) and row.extra.get("item_id"):
            found_item_ids.add(str(row.extra.get("item_id")))
    if not required_item_ids.issubset(found_item_ids):
        return True

    required_note_numbers = {str(n[0]) for n in templates["notes"]}
    note_rows = (
        db.query(FinancialNote)
        .filter(FinancialNote.period_id == period_id)
        .all()
    )
    notes_by_number = {str(n.note_number): n for n in note_rows}
    if not required_note_numbers.issubset(set(notes_by_number.keys())):
        return True

    for note_number in required_note_numbers:
        note = notes_by_number[note_number]
        extra = note.extra if isinstance(note.extra, dict) else {}
        table_format = extra.get("table_format")
        if not isinstance(table_format, dict) or not table_format.get("type"):
            return True
        statement_link = extra.get("statement_link")
        if not isinstance(statement_link, dict):
            return True
    return False


def _apply_ind_as_templates_without_note_deletion(db: Session, period_id: int) -> None:
    """Replace statement rows with current Ind AS templates, preserving notes."""
    templates = _seed_templates_for_standard(STANDARD_IND_AS)
    statement_templates = {
        "balance_sheet": templates["balance_sheet"],
        "profit_loss": templates["profit_loss"],
        "cash_flow": templates["cash_flow"],
    }
    if templates["changes_in_equity"]:
        statement_templates["changes_in_equity"] = templates["changes_in_equity"]

    v2_meta = templates.get("v2_metadata") or {}

    # Preserve any existing amounts where the same line label/section exists.
    existing_value_map: dict[tuple[str, str, str], tuple[float, float]] = {}
    for row in (
        db.query(FinancialLineItem)
        .filter(FinancialLineItem.period_id == period_id)
        .all()
    ):
        existing_value_map[(row.statement, row.section, row.label)] = (
            float(row.current_amount or 0),
            float(row.previous_amount or 0),
        )

    for statement in statement_templates.keys():
        db.query(FinancialLineItem).filter(
            FinancialLineItem.period_id == period_id,
            FinancialLineItem.statement == statement,
        ).delete(synchronize_session=False)

    for statement, rows in statement_templates.items():
        v2_items = list(v2_meta.get(statement) or [])
        v2_lookup: dict[tuple[str, str], dict[str, object]] = {}
        if v2_items:
            for v2_item in v2_items:
                v2_lookup[(v2_item[1], v2_item[2])] = {
                    "item_id": v2_item[0],
                    "indent": v2_item[6],
                    "parent_id": v2_item[7],
                }

        order = 0
        for idx, (section, label, note_ref, is_heading, is_total) in enumerate(rows):
            order += 10
            current_amount, previous_amount = existing_value_map.get(
                (statement, section, label),
                (0.0, 0.0),
            )
            extra = None
            v2_info = None
            if idx < len(v2_items):
                v2_item = v2_items[idx]
                if v2_item[1] == section and v2_item[2] == label:
                    v2_info = {
                        "item_id": v2_item[0],
                        "indent": v2_item[6],
                        "parent_id": v2_item[7],
                    }
            if not v2_info:
                v2_info = v2_lookup.get((section, label))
            if v2_info:
                extra = {
                    "item_id": v2_info["item_id"],
                    "indent": v2_info["indent"],
                    "parent_id": v2_info["parent_id"],
                }
            db.add(FinancialLineItem(
                period_id=period_id,
                statement=statement,
                section=section,
                label=label,
                note_ref=note_ref,
                current_amount=current_amount,
                previous_amount=previous_amount,
                is_heading=is_heading,
                is_total=is_total,
                display_order=order,
                extra=extra,
            ))

    # Upsert default note masters for the switched framework.
    existing_notes = {
        n.note_number: n
        for n in db.query(FinancialNote).filter(FinancialNote.period_id == period_id).all()
    }
    notes_config_lookup = {
        str(nc["note_number"]): nc
        for nc in (v2_meta.get("notes_config") or [])
    }
    note_statement_map = v2_meta.get("note_statement_map") or NOTE_STATEMENT_MAP
    line_label_by_id: dict[str, str] = {}
    for statement in ("balance_sheet", "profit_loss", "cash_flow", "changes_in_equity"):
        for v2_item in (v2_meta.get(statement) or []):
            line_label_by_id[str(v2_item[0])] = str(v2_item[2])

    for idx, (num, title) in enumerate(templates["notes"], start=1):
        note_number = str(num)
        nc = notes_config_lookup.get(note_number, {})
        link_cfg = note_statement_map.get(note_number, {})
        content_type = str(nc.get("content_type") or "table")
        default_text = str(nc.get("default_text") or "")
        line_ids = [str(v) for v in (link_cfg.get("line_ids") or [])]
        line_labels = [line_label_by_id[line_id] for line_id in line_ids if line_id in line_label_by_id]
        statement_link = {
            "statement": link_cfg.get("statement") or nc.get("statement"),
            "line_ids": line_ids,
            "line_labels": line_labels,
            "primary_line_id": line_ids[0] if line_ids else None,
            "primary_line_label": line_labels[0] if line_labels else None,
        }
        note_extra = {
            "note_type": nc.get("note_type"),
            "has_movement": bool(nc.get("has_movement", False)),
            "table_format": nc.get("table_format"),
            "statement": nc.get("statement"),
            "note_identifier": f"INDAS-N{note_number}",
            "statement_link": statement_link,
        }

        existing = existing_notes.get(note_number)
        if existing:
            existing.title = title
            existing.display_order = idx * 10
            existing.content_type = content_type
            if content_type == "table" and existing.table_data is None:
                existing.table_data = [{"label": "Particulars", "current": 0, "previous": 0}]
            if content_type == "text" and (existing.text_content is None or not str(existing.text_content).strip()):
                existing.text_content = default_text or existing.text_content
            cur_extra = existing.extra if isinstance(existing.extra, dict) else {}
            cur_extra.update(note_extra)
            existing.extra = cur_extra
            if nc.get("note_type"):
                existing.note_type = nc.get("note_type")
            continue
        db.add(FinancialNote(
            period_id=period_id,
            note_number=note_number,
            title=title,
            content_type=content_type,
            text_content=default_text if content_type == "text" else None,
            table_data=[{"label": "Particulars", "current": 0, "previous": 0}] if content_type == "table" else None,
            display_order=idx * 10,
            note_type=nc.get("note_type"),
            extra=note_extra,
        ))

    db.flush()


@router.post("/periods/{period_id}/compute")
def compute_period(
    period_id: int,
    standard: Optional[str] = Query(None, description="schedule_iii | ind_as"),
    branch_id: Optional[int] = Query(None),
    entity_gstin_id: Optional[int] = Query(None),
    entity_book_id: Optional[int] = Query(None),
    trial_balance_id: Optional[int] = Query(None, description="Use a saved trial balance snapshot as source"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Compute financial statements from Tally ledger + voucher data.

    Reads ledger opening balances and voucher transactions for the period
    date range, maps them to Schedule III line items, and updates amounts.
    Also populates Notes with ledger-wise breakdowns.
    """
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")

    try:
        _validate_financial_scope_filters(
            db,
            period_id=period_id,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        standard_key = normalize_financial_standard(standard or basis_to_standard(period.financial_basis))
        template_upgraded = False
        if standard_key == STANDARD_IND_AS:
            if _needs_ind_as_face_upgrade(db, period_id) or _needs_ind_as_metadata_upgrade(db, period_id):
                _apply_ind_as_templates_without_note_deletion(db, period_id)
                template_upgraded = True
        result = compute_financials(
            db,
            period_id,
            standard=standard_key,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
            trial_balance_id=trial_balance_id,
        )
        if branch_id is None and entity_gstin_id is None and entity_book_id is None:
            comparative_sync = _apply_previous_period_comparatives(db, period_id, standard=standard_key)
            if comparative_sync.get("linked"):
                db.commit()
                result["previous_period"] = comparative_sync
        else:
            result["previous_period"] = {"linked": False, "reason": "scope_filtered"}
        if template_upgraded:
            result["template_upgraded"] = True
    except ValueError as e:
        msg = str(e)
        status = 400 if "Unsupported financial standard" in msg else 404
        raise HTTPException(status, msg)
    return result


@router.get("/periods/{period_id}/preview")
def preview_computation(
    period_id: int,
    standard: Optional[str] = Query(None, description="schedule_iii | ind_as"),
    branch_id: Optional[int] = Query(None),
    entity_gstin_id: Optional[int] = Query(None),
    entity_book_id: Optional[int] = Query(None),
    trial_balance_id: Optional[int] = Query(None, description="Preview mapping using a trial balance snapshot"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Preview the Tally â†’ Schedule III mapping without saving.

    Returns all mapped & unmapped ledgers with their computed amounts,
    useful for verifying the mapping before running compute.
    """
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")

    try:
        _validate_financial_scope_filters(
            db,
            period_id=period_id,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        standard_key = normalize_financial_standard(standard or basis_to_standard(period.financial_basis))
        return get_computation_preview(
            db,
            period_id,
            standard=standard_key,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
            trial_balance_id=trial_balance_id,
        )
    except ValueError as e:
        msg = str(e)
        status = 400 if "Unsupported financial standard" in msg else 404
        raise HTTPException(status, msg)


@router.get("/group-mapping")
def list_group_mapping(
    company_id: int = Query(...),
    standard: str = Query(DEFAULT_STANDARD, description="schedule_iii | ind_as"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return the Tally group to financial statement mapping table for a company."""
    try:
        standard_key = normalize_financial_standard(standard)
        return get_mapping_table(db, company_id, standard=standard_key)
    except ValueError as e:
        raise HTTPException(400, str(e))


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Ledger-level Financial Mapping (view + edit) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

class LedgerMappingUpdate(BaseModel):
    note_ref: Optional[str] = None
    statement: Optional[str] = None
    sign: Optional[int] = None
    note_identifier: Optional[str] = None
    note_section: Optional[str] = None
    note_row_key: Optional[str] = None
    note_row_label: Optional[str] = None
    clear: bool = False

class BulkLedgerMappingUpdate(BaseModel):
    ledger_ids: List[int]
    note_ref: Optional[str] = None
    statement: Optional[str] = None
    sign: Optional[int] = None
    note_identifier: Optional[str] = None
    note_section: Optional[str] = None
    note_row_key: Optional[str] = None
    note_row_label: Optional[str] = None
    clear: bool = False


def _note_mapping_catalog_for_standard(standard_key: str) -> list[dict]:
    templates = _seed_templates_for_standard(standard_key)
    base_notes = [(str(num), title) for num, title in templates["notes"]]
    note_map = {num: title for num, title in base_notes}

    # Keep tax note available in Schedule III mapping workbook even if not in
    # default note master seed.
    if standard_key != STANDARD_IND_AS and "33" not in note_map:
        note_map["33"] = "Tax Expense"

    if standard_key == STANDARD_IND_AS:
        pl_refs: set[str] = set()
        pl_credit_refs: set[str] = set()
        bs_credit_refs: set[str] = set()

        for note_ref, cfg in NOTE_STATEMENT_MAP.items():
            statement = str(cfg.get("statement") or "")
            line_ids = [str(v) for v in (cfg.get("line_ids") or [])]
            if statement == "profit_loss":
                pl_refs.add(str(note_ref))
                if any(line_id in {"pl_revenue", "pl_other_income"} for line_id in line_ids):
                    pl_credit_refs.add(str(note_ref))
            elif statement == "balance_sheet":
                if any(
                    line_id.startswith("bs_eq_")
                    or line_id.startswith("bs_ncl")
                    or line_id.startswith("bs_cl")
                    for line_id in line_ids
                ):
                    bs_credit_refs.add(str(note_ref))
    else:
        pl_refs = {str(i) for i in range(24, 34)}
        pl_credit_refs = {"24", "25"}
        bs_credit_refs = {str(i) for i in range(1, 12)}

    def sort_key(note_ref: str):
        prefix = ""
        digits = ""
        suffix = ""
        for ch in note_ref:
            if ch.isdigit():
                digits += ch
            elif digits:
                suffix += ch
            else:
                prefix += ch
        num = int(digits) if digits else 0
        return (prefix, num, suffix)

    ordered_refs: list[str] = []
    seen_refs: set[str] = set()
    for note_ref, _ in base_notes:
        ref = str(note_ref)
        if ref in note_map and ref not in seen_refs:
            ordered_refs.append(ref)
            seen_refs.add(ref)

    for note_ref in sorted((ref for ref in note_map.keys() if ref not in seen_refs), key=sort_key):
        ordered_refs.append(note_ref)

    catalog: list[dict] = []
    for note_ref in ordered_refs:
        title = note_map[note_ref]
        if note_ref in pl_refs:
            statement = "profit_loss"
            sign = -1 if note_ref in pl_credit_refs else 1
        else:
            statement = "balance_sheet"
            sign = -1 if note_ref in bs_credit_refs else 1
        catalog.append({
            "note_ref": note_ref,
            "title": title,
            "statement": statement,
            "sign": sign,
        })
    return catalog


def _format_note_dropdown_value(note_ref: str, title: str | None) -> str:
    base_title = (title or "").strip()
    if base_title:
        return f"Note {note_ref} - {base_title}"
    return f"Note {note_ref}"


def _excel_safe_token(value: str) -> str:
    token = _to_key(value)
    if not token:
        return "x"
    if token[0].isdigit():
        return f"n_{token}"
    return token


def _build_ind_as_note_hierarchy_catalog() -> dict[str, Any]:
    note_catalog = _note_mapping_catalog_for_standard(STANDARD_IND_AS)
    templates = get_statement_templates(STANDARD_IND_AS)
    notes_cfg = templates.get("notes") or NOTES_CONFIG
    note_cfg_by_ref: dict[str, dict[str, Any]] = {}
    for note in notes_cfg:
        if not isinstance(note, dict):
            continue
        note_ref = str(note.get("note_number") or "").strip()
        if note_ref:
            note_cfg_by_ref[note_ref] = note

    primary_entries: list[dict[str, Any]] = []
    sections_by_note: dict[str, list[dict[str, Any]]] = {}
    rows_by_note_section: dict[tuple[str, str], list[dict[str, Any]]] = {}

    for item in note_catalog:
        note_ref = str(item.get("note_ref") or "").strip()
        if not note_ref:
            continue
        title = str(item.get("title") or "").strip()
        note_token = _to_key(note_ref) or "x"
        display = _format_note_dropdown_value(note_ref, title)
        note_identifier = f"INDAS-N{note_ref}"
        primary_entries.append({
            "note_ref": note_ref,
            "title": title,
            "display": display,
            "statement": str(item.get("statement") or ""),
            "sign": int(item.get("sign") or 1),
            "note_identifier": note_identifier,
            "note_token": note_token,
        })

        note_cfg = note_cfg_by_ref.get(note_ref)
        row_catalog = _build_note_row_catalog(note_cfg) if note_cfg else []
        section_index: dict[str, int] = {}
        sections: list[dict[str, Any]] = []
        section_rows: dict[str, list[dict[str, Any]]] = {}

        for row in row_catalog:
            row_key = str(row.get("row_key") or "").strip()
            row_label = str(row.get("row_label") or row_key).strip()
            if not row_key or not row_label:
                continue

            sec_key = str(row.get("section_key") or "").strip() or "main"
            sec_label = str(row.get("section_label") or "").strip() or "Main"
            if sec_key not in section_index:
                section_index[sec_key] = len(sections) + 1
                sec_display = sec_label
                sections.append({
                    "section_key": sec_key,
                    "section_label": sec_label,
                    "display": sec_display,
                    "section_token": _to_key(sec_key) or "main",
                    "section_index": section_index[sec_key],
                    "composite_token": f"{note_token}_{_to_key(sec_key) or 'main'}",
                })
                section_rows[sec_key] = []

            row_display = row_label
            section_rows[sec_key].append({
                "row_key": row_key,
                "row_label": row_label,
                "display": row_display,
                "row_token": _to_key(row_key) or "row",
            })

        sections_by_note[note_ref] = sections
        for sec in sections:
            rows_by_note_section[(note_ref, sec["section_key"])] = section_rows.get(sec["section_key"], [])

    return {
        "primary_entries": primary_entries,
        "sections_by_note": sections_by_note,
        "rows_by_note_section": rows_by_note_section,
    }


def _to_key(value: str) -> str:
    raw = (value or "").strip().lower().replace("&", " and ")
    raw = re.sub(r"[^a-z0-9]+", "_", raw)
    raw = re.sub(r"_+", "_", raw).strip("_")
    return raw


def _append_catalog_row(
    out: list[dict],
    seen: set[str],
    row_key: str,
    row_label: str,
    section_key: str | None = None,
    section_label: str | None = None,
) -> None:
    key = (row_key or "").strip()
    if not key or key in seen:
        return
    seen.add(key)
    out.append({
        "row_key": key,
        "row_label": (row_label or key).strip(),
        "section_key": (section_key or "").strip() or None,
        "section_label": (section_label or "").strip() or None,
    })


def _iter_note_rows(
    rows: list[Any] | None,
    section_key: str | None,
    section_label: str | None,
) -> list[dict]:
    entries: list[dict] = []
    seen: set[str] = set()
    if not isinstance(rows, list):
        return entries

    for row in rows:
        if isinstance(row, str):
            label = row.strip()
            if not label:
                continue
            base_key = _to_key(label)
            key = f"{section_key}__{base_key}" if section_key and base_key else base_key
            _append_catalog_row(entries, seen, key, label, section_key, section_label)
            continue

        if not isinstance(row, dict):
            continue

        label = str(row.get("label") or "").strip()
        row_id = str(row.get("id") or "").strip()
        base_key = row_id or _to_key(label)
        if base_key:
            key = f"{section_key}__{base_key}" if section_key else base_key
            _append_catalog_row(entries, seen, key, label or base_key, section_key, section_label)

        for sub_key in ("sub_rows", "items"):
            sub_rows = row.get(sub_key)
            if not isinstance(sub_rows, list):
                continue
            for sub in sub_rows:
                if not isinstance(sub, str):
                    continue
                sub_label = sub.strip()
                if not sub_label:
                    continue
                sub_base = _to_key(sub_label)
                if not sub_base:
                    continue
                key = f"{section_key}__{sub_base}" if section_key else sub_base
                _append_catalog_row(entries, seen, key, sub_label, section_key, section_label)

        nested_rows = row.get("rows")
        if isinstance(nested_rows, list):
            nested_section_key = (
                f"{section_key}__{base_key}" if section_key and base_key else (base_key or section_key or None)
            )
            nested_section_label = label or section_label
            nested_entries = _iter_note_rows(nested_rows, nested_section_key, nested_section_label)
            for item in nested_entries:
                _append_catalog_row(
                    entries,
                    seen,
                    str(item.get("row_key") or ""),
                    str(item.get("row_label") or ""),
                    item.get("section_key"),
                    item.get("section_label"),
                )

    return entries


def _build_note_row_catalog(note_config: dict[str, Any]) -> list[dict]:
    fmt = note_config.get("table_format")
    if not isinstance(fmt, dict):
        return []

    rows: list[dict] = []
    seen: set[str] = set()

    def merge(items: list[dict]) -> None:
        for item in items:
            _append_catalog_row(
                rows,
                seen,
                str(item.get("row_key") or ""),
                str(item.get("row_label") or ""),
                item.get("section_key"),
                item.get("section_label"),
            )

    fmt_type = str(fmt.get("type") or "")
    if fmt_type == "movement_schedule":
        is_investment_property_note = str(note_config.get("note_type") or "").strip() == "investment_property"
        categories = [str(c).strip() for c in (fmt.get("asset_categories") or []) if str(c).strip()]
        categories.append("Total")
        for sec in (fmt.get("sections") or []):
            if not isinstance(sec, dict):
                continue
            sec_id = str(sec.get("id") or _to_key(str(sec.get("label") or ""))).strip()
            sec_label = str(sec.get("label") or sec_id).strip()
            if not sec_id:
                continue
            for row in (sec.get("rows") or []):
                if isinstance(row, dict):
                    row_id = str(row.get("id") or _to_key(str(row.get("label") or ""))).strip()
                    row_label = str(row.get("label") or row_id).strip()
                elif isinstance(row, str):
                    row_id = _to_key(row)
                    row_label = row.strip()
                else:
                    continue
                if not row_id:
                    continue
                if is_investment_property_note and not (sec_id == "net_carrying" and row_id == "current"):
                    # For investment property, ledger mapping is restricted to:
                    # Net carrying amount â†’ As at end of current period (Audited)
                    continue
                for cat in categories:
                    cat_key = _to_key(cat) or "total"
                    row_key = f"{sec_id}_{row_id}_{cat_key}"
                    row_text = f"{sec_label} - {row_label} - {cat}"
                    _append_catalog_row(rows, seen, row_key, row_text, sec_id, sec_label)
        return rows

    merge(_iter_note_rows(fmt.get("rows"), None, None))
    merge(_iter_note_rows(fmt.get("main_rows"), "main", "Main"))

    for sec in (fmt.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        sec_label = str(sec.get("label") or "").strip()
        sec_key = str(sec.get("id") or _to_key(sec_label)).strip() or None
        merge(_iter_note_rows(sec.get("rows"), sec_key, sec_label or sec_key))

    for sec in (fmt.get("detail_tables") or []):
        if not isinstance(sec, dict):
            continue
        sec_label = str(sec.get("label") or "").strip()
        sec_key = str(sec.get("id") or _to_key(sec_label)).strip() or None
        merge(_iter_note_rows(sec.get("rows"), sec_key, sec_label or sec_key))

    for sec in (fmt.get("supplementary") or []):
        if not isinstance(sec, dict):
            continue
        sec_label = str(sec.get("label") or "").strip()
        sec_key = str(sec.get("id") or _to_key(sec_label)).strip() or None
        merge(_iter_note_rows(sec.get("rows"), sec_key, sec_label or sec_key))

    for sec in (fmt.get("sub_tables") or []):
        if not isinstance(sec, dict):
            continue
        sec_label = str(sec.get("label") or "").strip()
        sec_key = str(sec.get("id") or _to_key(sec_label)).strip() or None
        merge(_iter_note_rows(sec.get("rows"), sec_key, sec_label or sec_key))

    for sec in (fmt.get("sub_sections") or []):
        if not isinstance(sec, dict):
            continue
        sec_label = str(sec.get("label") or "").strip()
        sec_key = str(sec.get("id") or _to_key(sec_label)).strip() or None
        merge(_iter_note_rows(sec.get("rows"), sec_key, sec_label or sec_key))

    movement = fmt.get("movement_schedule")
    if isinstance(movement, dict):
        merge(_iter_note_rows(movement.get("rows"), "ecl_movement", str(movement.get("label") or "ECL movement")))

    msme = fmt.get("msme_disclosure")
    if isinstance(msme, dict):
        merge(_iter_note_rows(msme.get("rows"), "msme_disclosure", str(msme.get("label") or "MSME disclosure")))

    reconciliation = fmt.get("reconciliation")
    if isinstance(reconciliation, dict):
        merge(_iter_note_rows(reconciliation.get("rows"), "reconciliation", str(reconciliation.get("label") or "Reconciliation")))

    pledged_assets = fmt.get("pledged_assets")
    if isinstance(pledged_assets, dict):
        merge(_iter_note_rows(pledged_assets.get("rows"), "pledged_assets", str(pledged_assets.get("label") or "Pledged assets")))

    ageing = fmt.get("ageing_schedule")
    if isinstance(ageing, dict):
        periods = [str(p).strip() for p in (ageing.get("periods") or []) if str(p).strip()]
        categories = [str(c).strip() for c in (ageing.get("categories") or []) if str(c).strip()]
        for cat in categories:
            cat_key = _to_key(cat)
            for period in periods:
                period_key = _to_key(period)
                row_key = f"ageing__{cat_key}__{period_key}"
                row_label = f"Ageing - {cat} - {period}"
                _append_catalog_row(rows, seen, row_key, row_label, "ageing", "Ageing schedule")
            total_key = f"ageing__{cat_key}__total"
            total_label = f"Ageing - {cat} - Total"
            _append_catalog_row(rows, seen, total_key, total_label, "ageing", "Ageing schedule")

    return rows


@router.get("/note-row-catalog")
def get_note_row_catalog(
    standard: str = Query(DEFAULT_STANDARD, description="schedule_iii | ind_as"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return row-level identifiers for each note to support note-row ledger mapping."""
    try:
        standard_key = normalize_financial_standard(standard)
    except ValueError as e:
        raise HTTPException(400, str(e))

    if standard_key != STANDARD_IND_AS:
        base = _note_mapping_catalog_for_standard(standard_key)
        return [
            {
                "note_ref": item["note_ref"],
                "title": item["title"],
                "statement": item["statement"],
                "note_identifier": f"N{item['note_ref']}",
                "rows": [],
            }
            for item in base
        ]

    notes = get_statement_templates(standard_key).get("notes") or NOTES_CONFIG
    out: list[dict] = []
    for note in notes:
        if not isinstance(note, dict):
            continue
        note_ref = str(note.get("note_number") or "").strip()
        if not note_ref:
            continue
        out.append({
            "note_ref": note_ref,
            "title": str(note.get("title") or "").strip(),
            "statement": str(note.get("statement") or "").strip() or None,
            "note_identifier": f"INDAS-N{note_ref}",
            "rows": _build_note_row_catalog(note),
        })

    def sort_key(entry: dict) -> tuple:
        ref = str(entry.get("note_ref") or "")
        prefix = ""
        digits = ""
        suffix = ""
        for ch in ref:
            if ch.isdigit():
                digits += ch
            elif digits:
                suffix += ch
            else:
                prefix += ch
        num = int(digits) if digits else 0
        return (prefix, num, suffix)

    return sorted(out, key=sort_key)


@router.get("/ledger-mapping/xlsx")
def download_ledger_mapping_xlsx(
    company_id: int = Query(...),
    period_id: Optional[int] = Query(None),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    standard: str = Query(DEFAULT_STANDARD, description="schedule_iii | ind_as"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Download ledger financial mapping workbook with Note dropdowns."""
    try:
        standard_key = normalize_financial_standard(standard)
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as e:
        raise HTTPException(400, str(e))

    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.worksheet.datavalidation import DataValidation

    rows = get_ledger_mapping_with_movements(
        db,
        company_id,
        period_id,
        standard=standard_key,
        financial_basis=basis_key,
    )
    note_catalog = _note_mapping_catalog_for_standard(standard_key)
    note_lookup = {n["note_ref"]: n for n in note_catalog}

    if standard_key == STANDARD_IND_AS:
        from openpyxl.workbook.defined_name import DefinedName

        hierarchy = _build_ind_as_note_hierarchy_catalog()
        primary_entries = hierarchy["primary_entries"]
        sections_by_note = hierarchy["sections_by_note"]
        rows_by_note_section = hierarchy["rows_by_note_section"]

        primary_display_by_ref = {e["note_ref"]: e["display"] for e in primary_entries}
        section_display_map: dict[tuple[str, str], str] = {}
        row_display_map: dict[tuple[str, str, str], str] = {}

        def _normalize_match_phrase(value: str) -> str:
            phrase = str(value or "").lower().strip()
            phrase = phrase.replace("limited liability partnership", "llp")
            phrase = re.sub(r"[^a-z0-9]+", " ", phrase)
            return phrase.strip()

        def _tokenize_for_match(value: str) -> set[str]:
            stop_words = {"and", "of", "the", "for", "to", "in", "on", "at", "by", "net", "non", "current"}
            tokens: set[str] = set()
            for token in _normalize_match_phrase(value).split():
                t = token.strip()
                if not t or t in stop_words:
                    continue
                if len(t) > 3 and t.endswith("s"):
                    t = t[:-1]
                tokens.add(t)
            return tokens

        def _best_label_match(source_text: str, candidates: list[tuple[str, str]], min_score: float = 0.45) -> str:
            source_phrase = _normalize_match_phrase(source_text)
            source_tokens = _tokenize_for_match(source_text)
            if not source_phrase and not source_tokens:
                return ""
            best_key = ""
            best_score = 0.0
            for key, label in candidates:
                candidate_phrase = _normalize_match_phrase(label)
                if not candidate_phrase:
                    continue
                score = 0.0
                if source_phrase and (candidate_phrase in source_phrase or source_phrase in candidate_phrase):
                    score = 1.0
                else:
                    candidate_tokens = _tokenize_for_match(label)
                    if candidate_tokens:
                        overlap = len(source_tokens & candidate_tokens)
                        score = overlap / max(len(candidate_tokens), 1)
                if score > best_score:
                    best_score = score
                    best_key = key
            return best_key if best_score >= min_score else ""

        for note_ref, sections in sections_by_note.items():
            for sec in sections:
                sec_key = str(sec.get("section_key") or "")
                section_display_map[(note_ref, sec_key)] = str(sec.get("display") or sec.get("section_label") or "")
                for row_item in rows_by_note_section.get((note_ref, sec_key), []):
                    row_key = str(row_item.get("row_key") or "")
                    row_display_map[(note_ref, sec_key, row_key)] = str(row_item.get("display") or row_item.get("row_label") or "")

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Mapping"

        ws["A1"] = "Framework"
        ws["B1"] = standard_key
        ws["A2"] = "Instructions"
        ws["B2"] = (
            "Select Primary Note, then Sub Note, then Sub-sub Note. "
            "Use __AUTO__ in Selected Primary Note to clear custom override."
        )
        ws["A1"].font = Font(bold=True)
        ws["A2"].font = Font(bold=True)

        headers = [
            "Ledger ID",
            "Ledger Name",
            "Tally Group",
            "Primary Group",
            "Current Primary Note",
            "Current Sub Note",
            "Current Sub Sub Note",
            "Selected Primary Note",
            "Selected Sub Note",
            "Selected Sub Sub Note",
            "_Note Token",
        ]
        header_row = 4
        header_fill = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF")
        for col_idx, header in enumerate(headers, 1):
            cell = ws.cell(row=header_row, column=col_idx, value=header)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center")

        data_start = header_row + 1
        for i, row in enumerate(rows, start=data_start):
            current_ref = str(row.get("note_ref") or "").strip()
            current_section = str(row.get("note_section") or "").strip()
            current_row_key = str(row.get("note_row_key") or "").strip()
            current_row_label = str(row.get("note_row_label") or "").strip()
            resolved_section = current_section
            ledger_hint = str(row.get("ledger") or "").strip()

            sections_for_note = sections_by_note.get(current_ref, []) if current_ref else []
            if current_ref and not resolved_section:
                if current_row_key:
                    for sec in sections_for_note:
                        sec_key = str(sec.get("section_key") or "").strip()
                        if not sec_key:
                            continue
                        sec_rows = rows_by_note_section.get((current_ref, sec_key), [])
                        if any(str(r.get("row_key") or "").strip() == current_row_key for r in sec_rows):
                            resolved_section = sec_key
                            break
                if not resolved_section and sections_for_note:
                    main_section = next(
                        (
                            str(sec.get("section_key") or "").strip()
                            for sec in sections_for_note
                            if str(sec.get("section_key") or "").strip() in {"main", "__main__"}
                        ),
                        "",
                    )
                    if main_section:
                        resolved_section = main_section
                    elif len(sections_for_note) == 1:
                        resolved_section = str(sections_for_note[0].get("section_key") or "").strip()
                    else:
                        section_candidates = [
                            (
                                str(sec.get("section_key") or "").strip(),
                                str(sec.get("display") or sec.get("section_label") or "").strip(),
                            )
                            for sec in sections_for_note
                            if str(sec.get("section_key") or "").strip()
                        ]
                        inferred_section = _best_label_match(ledger_hint, section_candidates)
                        if inferred_section:
                            resolved_section = inferred_section

            current_primary = primary_display_by_ref.get(current_ref, "")
            current_sub = section_display_map.get((current_ref, resolved_section), "")
            if not current_sub:
                if resolved_section in {"main", "__main__"}:
                    default_sec = next(
                        (
                            str(sec.get("display") or sec.get("section_label") or "").strip()
                            for sec in sections_for_note
                            if str(sec.get("section_key") or "").strip() == resolved_section
                        ),
                        "",
                    )
                    current_sub = default_sec
                else:
                    current_sub = resolved_section

            current_sub_sub = row_display_map.get((current_ref, resolved_section, current_row_key), "")
            if not current_sub_sub and current_row_label:
                current_sub_sub = current_row_label

            if current_row_key and not current_sub_sub and current_ref and resolved_section:
                for entry in rows_by_note_section.get((current_ref, resolved_section), []):
                    if str(entry.get("row_key") or "") == current_row_key:
                        current_sub_sub = str(entry.get("display") or entry.get("row_label") or "")
                        break
                if not current_sub_sub:
                    current_sub_sub = current_row_key
            if not current_sub_sub and current_ref and resolved_section:
                row_candidates = [
                    (
                        str(entry.get("row_key") or "").strip(),
                        str(entry.get("display") or entry.get("row_label") or "").strip(),
                    )
                    for entry in rows_by_note_section.get((current_ref, resolved_section), [])
                    if str(entry.get("row_key") or "").strip()
                ]
                inferred_row_key = _best_label_match(ledger_hint, row_candidates)
                if inferred_row_key:
                    current_sub_sub = row_display_map.get((current_ref, resolved_section, inferred_row_key), "") or inferred_row_key

            ws.cell(row=i, column=1, value=row.get("ledger_id"))
            ws.cell(row=i, column=2, value=row.get("ledger"))
            ws.cell(row=i, column=3, value=row.get("group"))
            ws.cell(row=i, column=4, value=row.get("primary_group"))
            ws.cell(row=i, column=5, value=current_primary)
            ws.cell(row=i, column=6, value=current_sub)
            ws.cell(row=i, column=7, value=current_sub_sub)
            ws.cell(row=i, column=8, value=current_primary)
            ws.cell(row=i, column=9, value=current_sub)
            ws.cell(row=i, column=10, value=current_sub_sub)

            token_formula = f'=IFERROR(VLOOKUP($H{i},Lookups!$A:$G,7,FALSE),"")'
            ws.cell(row=i, column=11, value=token_formula)

        look = wb.create_sheet("Lookups")
        look.append(["Primary Note", "Note Ref", "Title", "Statement", "Nature Sign", "Note Identifier", "Note Token"])
        look.append(["__AUTO__ - Use Auto Mapping (clear custom override)", "__AUTO__", "Use Auto Mapping (clear custom override)", "", "", "", ""])
        for e in primary_entries:
            look.append([
                e["display"],
                e["note_ref"],
                e["title"],
                e["statement"],
                e["sign"],
                e["note_identifier"],
                e["note_token"],
            ])
        look.sheet_state = "hidden"

        dv_sheet = wb.create_sheet("DV")
        dv_sheet.sheet_state = "hidden"
        dv_col = 1

        def _col_letter(idx: int) -> str:
            n = idx
            out = ""
            while n > 0:
                n, rem = divmod(n - 1, 26)
                out = chr(65 + rem) + out
            return out

        def _add_named_range(name: str, values: list[str]) -> None:
            nonlocal dv_col
            if not values:
                values = [""]
            col_letter = _col_letter(dv_col)
            for row_idx, value in enumerate(values, start=1):
                dv_sheet.cell(row=row_idx, column=dv_col, value=value)
            ref = f"'DV'!${col_letter}$1:${col_letter}${len(values)}"
            wb.defined_names.add(DefinedName(name=name, attr_text=ref))
            dv_col += 1

        _add_named_range("sub_empty", [""])
        _add_named_range("ssn_empty", [""])

        for e in primary_entries:
            note_ref = str(e["note_ref"])
            note_token = str(e["note_token"])
            sections = sections_by_note.get(note_ref, [])
            section_values = [str(sec.get("display") or sec.get("section_label") or "") for sec in sections]
            _add_named_range(f"sub_{_excel_safe_token(note_token)}", section_values)

            for sec in sections:
                section_index = int(sec.get("section_index") or 0)
                section_key = str(sec.get("section_key") or "")
                row_values = [
                    str(r.get("display") or r.get("row_label") or "")
                    for r in rows_by_note_section.get((note_ref, section_key), [])
                ]
                _add_named_range(f"ssn_{_excel_safe_token(note_token)}_{section_index}", row_values)

        max_lookup_row = 2 + len(primary_entries)
        max_data_row = max(data_start, data_start + len(rows) - 1)

        dv_primary = DataValidation(
            type="list",
            formula1=f"=Lookups!$A$2:$A${max_lookup_row}",
            allow_blank=True,
            showErrorMessage=True,
            errorTitle="Invalid Primary Note",
            error="Select a Primary Note from dropdown values only.",
        )
        ws.add_data_validation(dv_primary)
        dv_primary.add(f"H{data_start}:H{max_data_row}")

        dv_sub = DataValidation(
            type="list",
            formula1=(
                f'=IFERROR('
                f'INDIRECT("sub_"&VLOOKUP($H{data_start},Lookups!$A:$G,7,FALSE)),'
                f'INDIRECT("sub_empty")'
                f')'
            ),
            allow_blank=True,
            showErrorMessage=True,
            errorTitle="Invalid Sub Note",
            error="Select a Sub Note from dropdown values only.",
        )
        ws.add_data_validation(dv_sub)
        dv_sub.add(f"I{data_start}:I{max_data_row}")

        dv_sub_sub = DataValidation(
            type="list",
            formula1=(
                f'=IFERROR('
                f'INDIRECT("ssn_"'
                f'&VLOOKUP($H{data_start},Lookups!$A:$G,7,FALSE)'
                f'&"_"'
                f'&MATCH($I{data_start},INDIRECT("sub_"&VLOOKUP($H{data_start},Lookups!$A:$G,7,FALSE)),0)),'
                f'INDIRECT("ssn_empty")'
                f')'
            ),
            allow_blank=True,
            showErrorMessage=True,
            errorTitle="Invalid Sub Sub Note",
            error="Select a Sub Sub Note from dropdown values only.",
        )
        ws.add_data_validation(dv_sub_sub)
        dv_sub_sub.add(f"J{data_start}:J{max_data_row}")

        widths = {
            "A": 10,
            "B": 36,
            "C": 24,
            "D": 22,
            "E": 28,
            "F": 30,
            "G": 36,
            "H": 28,
            "I": 30,
            "J": 36,
            "K": 12,
        }
        for col, w in widths.items():
            ws.column_dimensions[col].width = w
        ws.column_dimensions["K"].hidden = True
        ws.freeze_panes = "A5"

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": f"attachment; filename=ledger_mapping_{standard_key}_company_{company_id}.xlsx",
            },
        )

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Mapping"

    ws["A1"] = "Framework"
    ws["B1"] = standard_key
    ws["A2"] = "Instructions"
    ws["B2"] = "Edit only 'Selected Note Ref' using dropdown (Note Number + Name). Use __AUTO__ to clear custom override."
    ws["A1"].font = Font(bold=True)
    ws["A2"].font = Font(bold=True)

    headers = [
        "Ledger ID",
        "Ledger Name",
        "Tally Group",
        "Primary Group",
        "Opening",
        "Dr",
        "Cr",
        "Closing",
        "Current Note Ref",
        "Current Note Label",
        "Selected Note Ref",
    ]
    header_row = 4
    header_fill = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx, header in enumerate(headers, 1):
        cell = ws.cell(row=header_row, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    data_start = header_row + 1
    for i, row in enumerate(rows, start=data_start):
        current_ref = str(row.get("note_ref") or "")
        current_label = note_lookup.get(current_ref, {}).get("title", "")
        current_display = _format_note_dropdown_value(current_ref, current_label) if current_ref else ""

        ws.cell(row=i, column=1, value=row.get("ledger_id"))
        ws.cell(row=i, column=2, value=row.get("ledger"))
        ws.cell(row=i, column=3, value=row.get("group"))
        ws.cell(row=i, column=4, value=row.get("primary_group"))
        ws.cell(row=i, column=5, value=float(row.get("opening") or 0))
        ws.cell(row=i, column=6, value=float(row.get("dr") or 0))
        ws.cell(row=i, column=7, value=float(row.get("cr") or 0))
        ws.cell(row=i, column=8, value=float(row.get("closing") or 0))
        ws.cell(row=i, column=9, value=current_ref)
        ws.cell(row=i, column=10, value=current_display)
        ws.cell(row=i, column=11, value=current_display)

    # Numeric formatting
    for r in range(data_start, data_start + len(rows)):
        for c in (5, 6, 7, 8):
            ws.cell(row=r, column=c).number_format = '#,##0.00'

    # Lookup sheet used for dropdown list.
    look = wb.create_sheet("Lookups")
    look.append(["Dropdown Value", "Note Ref", "Label", "Statement", "Nature Sign"])
    look.append(["__AUTO__ - Use Auto Mapping (clear custom override)", "__AUTO__", "Use Auto Mapping (clear custom override)", "", ""])
    for n in note_catalog:
        look.append([
            _format_note_dropdown_value(n["note_ref"], n["title"]),
            n["note_ref"],
            n["title"],
            n["statement"],
            n["sign"],
        ])
    look.sheet_state = "hidden"

    max_lookup_row = 2 + len(note_catalog)
    max_data_row = max(data_start, data_start + len(rows) - 1)
    dv = DataValidation(
        type="list",
        formula1=f"=Lookups!$A$2:$A${max_lookup_row}",
        allow_blank=True,
        showErrorMessage=True,
        errorTitle="Invalid Note Selection",
        error="Select a note from dropdown values only.",
    )
    ws.add_data_validation(dv)
    dv.add(f"K{data_start}:K{max_data_row}")

    widths = {
        "A": 10, "B": 36, "C": 22, "D": 22, "E": 14, "F": 14, "G": 14, "H": 14,
        "I": 16, "J": 40, "K": 18,
    }
    for col, w in widths.items():
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A5"

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename=ledger_mapping_{standard_key}_company_{company_id}.xlsx",
        },
    )


@router.post("/ledger-mapping/xlsx-import")
async def import_ledger_mapping_xlsx(
    company_id: int = Query(...),
    period_id: Optional[int] = Query(None),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    standard: str = Query(DEFAULT_STANDARD, description="schedule_iii | ind_as"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Upload edited ledger mapping workbook and apply note overrides."""
    try:
        standard_key = normalize_financial_standard(standard)
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as e:
        raise HTTPException(400, str(e))

    filename = (file.filename or "").lower()
    if not filename.endswith(".xlsx"):
        raise HTTPException(400, "Please upload an .xlsx file.")

    import openpyxl

    content = await file.read()
    if not content:
        raise HTTPException(400, "Uploaded file is empty.")

    try:
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True)
    except Exception:
        raise HTTPException(400, "Invalid workbook. Please upload a valid .xlsx file.")

    ws = wb["Mapping"] if "Mapping" in wb.sheetnames else wb.active
    # Strict framework validation: template workbook carries framework in B1.
    # If present and mismatched, reject import immediately.
    framework_cell = ws.cell(row=1, column=2).value
    if framework_cell is not None and str(framework_cell).strip():
        try:
            workbook_standard = normalize_financial_standard(str(framework_cell).strip())
        except ValueError:
            raise HTTPException(400, f"Workbook framework '{framework_cell}' is invalid.")
        if workbook_standard != standard_key:
            raise HTTPException(
                400,
                f"Workbook framework mismatch: file is '{workbook_standard}' but selected standard is '{standard_key}'.",
            )

    header_row = 4
    headers = {
        str(ws.cell(row=header_row, column=c).value or "").strip().lower(): c
        for c in range(1, ws.max_column + 1)
    }
    ledger_id_col = headers.get("ledger id")
    selected_ref_col = headers.get("selected note ref")
    selected_primary_col = headers.get("selected primary note")
    selected_sub_col = headers.get("selected sub note")
    selected_sub_sub_col = headers.get("selected sub sub note")
    current_primary_col = headers.get("current primary note")
    current_sub_col = headers.get("current sub note")
    current_sub_sub_col = headers.get("current sub sub note")
    if not ledger_id_col or (not selected_ref_col and not selected_primary_col):
        raise HTTPException(
            400,
            "Workbook format mismatch. Missing 'Ledger ID' and mapping columns. "
            "Expected either 'Selected Note Ref' or 'Selected Primary Note'.",
        )

    note_catalog = _note_mapping_catalog_for_standard(standard_key)
    note_choice_map = {n["note_ref"]: {"statement": n["statement"], "sign": n["sign"]} for n in note_catalog}
    note_choice_map["__AUTO__"] = {"statement": "", "sign": 0}
    dropdown_value_to_ref: dict[str, str] = {}
    for n in note_catalog:
        note_ref = str(n["note_ref"])
        title = str(n.get("title") or "").strip()
        dropdown = _format_note_dropdown_value(note_ref, title)
        fallback = f"{note_ref} - {title}" if title else note_ref
        dropdown_value_to_ref[note_ref.lower()] = note_ref
        dropdown_value_to_ref[dropdown.lower()] = note_ref
        dropdown_value_to_ref[fallback.lower()] = note_ref
    dropdown_value_to_ref["__auto__"] = "__AUTO__"
    dropdown_value_to_ref["__auto__ - use auto mapping (clear custom override)"] = "__AUTO__"

    def normalize_selected_note(raw_value: object) -> str:
        text = str(raw_value).strip() if raw_value is not None else ""
        if not text:
            return ""
        lower_text = text.lower()
        if lower_text.startswith("__auto__"):
            return "__AUTO__"
        if lower_text in dropdown_value_to_ref:
            return dropdown_value_to_ref[lower_text]

        # Accept partially edited values like:
        # "Note 4a - Non-Current Trade Payables" or "4a - Non-Current Trade Payables"
        candidate = text
        if candidate.lower().startswith("note "):
            candidate = candidate[5:].strip()
        candidate = candidate.split(" - ", 1)[0].strip()
        if candidate in note_choice_map:
            return candidate
        return ""

    hierarchy = _build_ind_as_note_hierarchy_catalog() if selected_primary_col else None
    primary_map: dict[str, str] = {}
    section_map: dict[tuple[str, str], dict[str, str]] = {}
    row_map: dict[tuple[str, str, str], dict[str, str]] = {}
    if hierarchy:
        for primary in hierarchy["primary_entries"]:
            note_ref = str(primary.get("note_ref") or "").strip()
            display = str(primary.get("display") or "").strip()
            if note_ref:
                primary_map[note_ref.lower()] = note_ref
                primary_map[display.lower()] = note_ref

        for note_ref, sections in hierarchy["sections_by_note"].items():
            for sec in sections:
                sec_key = str(sec.get("section_key") or "").strip()
                sec_label = str(sec.get("section_label") or "").strip()
                sec_display = str(sec.get("display") or sec_label).strip()
                if sec_key:
                    section_map[(note_ref, sec_display.lower())] = {
                        "section_key": sec_key,
                        "section_label": sec_label,
                    }
                    section_map[(note_ref, sec_label.lower())] = {
                        "section_key": sec_key,
                        "section_label": sec_label,
                    }
                    section_map[(note_ref, sec_key.lower())] = {
                        "section_key": sec_key,
                        "section_label": sec_label,
                    }

                for row_item in hierarchy["rows_by_note_section"].get((note_ref, sec_key), []):
                    row_key = str(row_item.get("row_key") or "").strip()
                    row_label = str(row_item.get("row_label") or row_key).strip()
                    row_display = str(row_item.get("display") or row_label).strip()
                    if not row_key:
                        continue
                    payload = {"row_key": row_key, "row_label": row_label}
                    row_map[(note_ref, sec_key, row_display.lower())] = payload
                    row_map[(note_ref, sec_key, row_label.lower())] = payload
                    row_map[(note_ref, sec_key, row_key.lower())] = payload

    current_rows = get_ledger_mapping_with_movements(
        db,
        company_id,
        period_id,
        standard=standard_key,
        financial_basis=basis_key,
    )
    current_by_id = {int(r["ledger_id"]): r for r in current_rows}

    ledger_ids = [int(r["ledger_id"]) for r in current_rows]
    ledgers = db.query(LedgerMaster).filter(LedgerMaster.id.in_(ledger_ids)).all() if ledger_ids else []
    ledger_by_id = {int(l.id): l for l in ledgers}

    updated = 0
    cleared = 0
    skipped = 0
    errors: list[dict] = []

    for r in range(header_row + 1, ws.max_row + 1):
        raw_ledger_id = ws.cell(row=r, column=ledger_id_col).value
        if raw_ledger_id in (None, ""):
            continue
        try:
            ledger_id = int(float(raw_ledger_id))
        except (TypeError, ValueError):
            errors.append({"row": r, "error": "Invalid Ledger ID"})
            continue
        current = current_by_id.get(ledger_id, {})

        selected_ref = ""
        selected_section_key = ""
        selected_row_key = ""
        selected_row_label = ""
        selected_note_identifier = ""

        if selected_primary_col:
            primary_raw = ws.cell(row=r, column=selected_primary_col).value
            sub_raw = ws.cell(row=r, column=selected_sub_col).value if selected_sub_col else None
            sub_sub_raw = ws.cell(row=r, column=selected_sub_sub_col).value if selected_sub_sub_col else None

            primary_text = str(primary_raw).strip() if primary_raw is not None else ""
            sub_text = str(sub_raw).strip() if sub_raw is not None else ""
            sub_sub_text = str(sub_sub_raw).strip() if sub_sub_raw is not None else ""
            current_primary_text = (
                str(ws.cell(row=r, column=current_primary_col).value).strip()
                if current_primary_col and ws.cell(row=r, column=current_primary_col).value is not None
                else ""
            )
            current_sub_text = (
                str(ws.cell(row=r, column=current_sub_col).value).strip()
                if current_sub_col and ws.cell(row=r, column=current_sub_col).value is not None
                else ""
            )
            current_sub_sub_text = (
                str(ws.cell(row=r, column=current_sub_sub_col).value).strip()
                if current_sub_sub_col and ws.cell(row=r, column=current_sub_sub_col).value is not None
                else ""
            )

            if (
                primary_text.lower() == current_primary_text.lower()
                and sub_text.lower() == current_sub_text.lower()
                and sub_sub_text.lower() == current_sub_sub_text.lower()
            ):
                skipped += 1
                continue

            if not primary_text and not sub_text and not sub_sub_text:
                skipped += 1
                continue
            if not primary_text and (sub_text or sub_sub_text):
                errors.append({"row": r, "ledger_id": ledger_id, "error": "Select Primary Note before Sub/Sub-sub note."})
                continue

            primary_key = primary_text.lower()
            if primary_key.startswith("__auto__"):
                selected_ref = "__AUTO__"
            else:
                selected_ref = primary_map.get(primary_key, "")
                if not selected_ref:
                    selected_ref = normalize_selected_note(primary_raw)

            if not selected_ref:
                errors.append({"row": r, "ledger_id": ledger_id, "error": f"Invalid primary note selection '{primary_raw}'"})
                continue

            if selected_ref != "__AUTO__":
                if selected_ref not in note_choice_map:
                    errors.append({"row": r, "ledger_id": ledger_id, "error": f"Invalid primary note selection '{primary_raw}'"})
                    continue
                selected_note_identifier = f"INDAS-N{selected_ref}"

                if sub_text:
                    sec = section_map.get((selected_ref, sub_text.lower()))
                    if not sec:
                        errors.append({
                            "row": r,
                            "ledger_id": ledger_id,
                            "error": f"Invalid sub note '{sub_raw}' for primary note {selected_ref}",
                        })
                        continue
                    selected_section_key = str(sec.get("section_key") or "").strip()

                if sub_sub_text:
                    if not selected_section_key:
                        errors.append({
                            "row": r,
                            "ledger_id": ledger_id,
                            "error": "Select Sub Note before Sub Sub Note.",
                        })
                        continue
                    row_info = row_map.get((selected_ref, selected_section_key, sub_sub_text.lower()))
                    if not row_info:
                        current_note_ref = str(current.get("note_ref") or "").strip()
                        current_section = str(current.get("note_section") or "").strip()
                        current_row_key = str(current.get("note_row_key") or "").strip()
                        current_row_label = str(current.get("note_row_label") or current_row_key).strip()
                        matches_existing_custom_key = (
                            current_note_ref == selected_ref
                            and current_section == selected_section_key
                            and current_row_key
                            and sub_sub_text.lower() in {current_row_key.lower(), current_row_label.lower()}
                        )
                        if matches_existing_custom_key:
                            selected_row_key = current_row_key
                            selected_row_label = current_row_label
                            continue
                        errors.append({
                            "row": r,
                            "ledger_id": ledger_id,
                            "error": f"Invalid sub sub note '{sub_sub_raw}' for selected sub note.",
                        })
                        continue
                    selected_row_key = str(row_info.get("row_key") or "").strip()
                    selected_row_label = str(row_info.get("row_label") or selected_row_key).strip()
        else:
            selected_raw = ws.cell(row=r, column=selected_ref_col).value
            selected_text = str(selected_raw).strip() if selected_raw is not None else ""
            selected_ref = normalize_selected_note(selected_raw)
            if not selected_text:
                skipped += 1
                continue
            if not selected_ref:
                errors.append({"row": r, "ledger_id": ledger_id, "error": f"Invalid note selection '{selected_raw}'"})
                continue

            if selected_ref not in note_choice_map:
                errors.append({"row": r, "ledger_id": ledger_id, "error": f"Invalid note selection '{selected_raw}'"})
                continue

        ledger = ledger_by_id.get(ledger_id)
        if not ledger:
            errors.append({"row": r, "ledger_id": ledger_id, "error": "Ledger not found for this company"})
            continue

        extra = dict(ledger.extra or {})

        if selected_ref == "__AUTO__":
            if get_custom_mapping_for_basis(extra, financial_basis=basis_key) is not None:
                ledger.extra = set_custom_mapping_for_basis(
                    extra,
                    financial_basis=basis_key,
                    mapping=None,
                )
                cleared += 1
            else:
                skipped += 1
            continue

        target = note_choice_map[selected_ref]
        current_note_ref = str(current.get("note_ref") or "").strip()
        current_note_identifier = str(current.get("note_identifier") or "").strip()
        selected_note_identifier_cmp = str(selected_note_identifier or "").strip()
        if standard_key == STANDARD_IND_AS and selected_ref and selected_ref != "__AUTO__":
            default_identifier = f"INDAS-N{selected_ref}"
            if not selected_note_identifier_cmp:
                selected_note_identifier_cmp = default_identifier
            if not current_note_identifier and current_note_ref == selected_ref:
                current_note_identifier = default_identifier

        same_as_current = (
            current_note_ref == selected_ref
            and str(current.get("statement") or "") == str(target["statement"])
            and int(current.get("sign") or 0) == int(target["sign"])
            and current_note_identifier == selected_note_identifier_cmp
            and str(current.get("note_section") or "") == str(selected_section_key or "")
            and str(current.get("note_row_key") or "") == str(selected_row_key or "")
        )
        if same_as_current:
            skipped += 1
            continue

        mapping_payload: dict[str, Any] = {
            "note_ref": selected_ref,
            "statement": target["statement"],
            "sign": int(target["sign"]),
        }
        if selected_note_identifier:
            mapping_payload["note_identifier"] = selected_note_identifier
        if selected_section_key:
            mapping_payload["note_section"] = selected_section_key
        if selected_row_key:
            mapping_payload["note_row_key"] = selected_row_key
        if selected_row_label:
            mapping_payload["note_row_label"] = selected_row_label
        ledger.extra = set_custom_mapping_for_basis(
            extra,
            financial_basis=basis_key,
            mapping=mapping_payload,
        )
        updated += 1

    db.commit()
    return {
        "standard": standard_key,
        "rows_processed": max(ws.max_row - header_row, 0),
        "updated": updated,
        "cleared": cleared,
        "skipped": skipped,
        "errors": errors[:100],
        "error_count": len(errors),
    }


@router.get("/ledger-mapping")
def get_ledger_mapping(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    standard: str = Query(DEFAULT_STANDARD, description="schedule_iii | ind_as"),
    include_movements: bool = Query(True, description="Include period-wise Dr/Cr movements"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return all ledgers with mapping (auto + custom overrides) and optional period movements."""
    try:
        standard_key = normalize_financial_standard(standard)
        basis_key = normalize_financial_basis(financial_basis)
        return get_ledger_mapping_with_movements(
            db,
            company_id,
            period_id,
            standard=standard_key,
            financial_basis=basis_key,
            include_movements=include_movements,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.put("/ledger-mapping/{ledger_id}")
def update_ledger_mapping(
    ledger_id: int,
    req: LedgerMappingUpdate,
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Override a single ledger's Schedule III mapping.  Send clear=true to revert to auto."""
    ledger = db.query(LedgerMaster).filter(LedgerMaster.id == ledger_id).first()
    if not ledger:
        raise HTTPException(404, "Ledger not found")
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    extra = dict(ledger.extra or {})
    if req.clear:
        extra = set_custom_mapping_for_basis(
            extra,
            financial_basis=basis_key,
            mapping=None,
        )
    else:
        if not (req.note_ref and req.statement and req.sign is not None):
            raise HTTPException(400, "note_ref, statement and sign are required when clear=false")
        mapping_payload = {
            "note_ref": req.note_ref,
            "statement": req.statement,
            "sign": req.sign,
        }
        for field in ("note_identifier", "note_section", "note_row_key", "note_row_label"):
            value = getattr(req, field)
            if isinstance(value, str) and value.strip():
                mapping_payload[field] = value.strip()
        extra = set_custom_mapping_for_basis(
            extra,
            financial_basis=basis_key,
            mapping=mapping_payload,
        )
    ledger.extra = extra
    db.commit()
    return {"success": True, "ledger_id": ledger_id, "financial_basis": basis_key, "extra": extra}


@router.put("/ledger-mapping-bulk")
def bulk_update_ledger_mapping(
    req: BulkLedgerMappingUpdate,
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Bulk override mapping for multiple ledgers at once."""
    if not req.clear and not (req.note_ref and req.statement and req.sign is not None):
        raise HTTPException(400, "note_ref, statement and sign are required when clear=false")
    mapping_payload = None
    if not req.clear:
        mapping_payload = {
            "note_ref": req.note_ref,
            "statement": req.statement,
            "sign": req.sign,
        }
        for field in ("note_identifier", "note_section", "note_row_key", "note_row_label"):
            value = getattr(req, field)
            if isinstance(value, str) and value.strip():
                mapping_payload[field] = value.strip()

    updated = 0
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    for lid in req.ledger_ids:
        ledger = db.query(LedgerMaster).filter(LedgerMaster.id == lid).first()
        if not ledger:
            continue
        extra = dict(ledger.extra or {})
        if req.clear:
            extra = set_custom_mapping_for_basis(
                extra,
                financial_basis=basis_key,
                mapping=None,
            )
        else:
            extra = set_custom_mapping_for_basis(
                extra,
                financial_basis=basis_key,
                mapping=mapping_payload,
            )
        ledger.extra = extra
        updated += 1
    db.commit()
    return {"success": True, "financial_basis": basis_key, "updated": updated}


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Monthly Breakdown â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

@router.get("/periods/{period_id}/monthly")
def get_monthly_breakdown(
    period_id: int,
    standard: Optional[str] = Query(None, description="schedule_iii | ind_as"),
    branch_id: Optional[int] = Query(None),
    entity_gstin_id: Optional[int] = Query(None),
    entity_book_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return month-by-month breakdown for current period and linked previous period."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")
    period_basis = normalize_financial_basis(getattr(period, "financial_basis", None))

    try:
        _validate_financial_scope_filters(
            db,
            period_id=period_id,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        standard_key = normalize_financial_standard(standard or basis_to_standard(period.financial_basis))
        payload = compute_monthly(
            db,
            period_id,
            standard=standard_key,
            branch_id=branch_id,
            entity_gstin_id=entity_gstin_id,
            entity_book_id=entity_book_id,
        )
        previous_payload = None
        if period:
            previous_period = None
            if period.previous_start_date and period.previous_end_date:
                previous_payload = compute_monthly(
                    db,
                    period_id,
                    standard=standard_key,
                    range_start=period.previous_start_date,
                    range_end=period.previous_end_date,
                    period_name="Previous Period",
                    branch_id=branch_id,
                    entity_gstin_id=entity_gstin_id,
                    entity_book_id=entity_book_id,
                )
            else:
                if period.previous_period_id:
                    previous_period = (
                        db.query(FinancialPeriod)
                        .filter(
                            FinancialPeriod.id == period.previous_period_id,
                            FinancialPeriod.company_id == period.company_id,
                            FinancialPeriod.financial_basis == period_basis,
                        )
                        .first()
                    )
                if previous_period:
                    previous_payload = compute_monthly(
                        db,
                        previous_period.id,
                        standard=standard_key,
                        branch_id=branch_id,
                        entity_gstin_id=entity_gstin_id,
                        entity_book_id=entity_book_id,
                    )
        payload["previous_period"] = previous_payload
        return payload
    except ValueError as e:
        msg = str(e)
        status = 400 if "Unsupported financial standard" in msg else 404
        raise HTTPException(status, msg)


# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
# â”€â”€â”€ Seed Schedule III Template â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

SCHEDULE_III_BALANCE_SHEET = [
    # â”€â”€ EQUITY & LIABILITIES â”€â”€
    ("equity_and_liabilities", "EQUITY AND LIABILITIES", None, True, True),
    # Shareholders' Funds
    ("equity", "Shareholders' Funds", None, True, False),
    ("equity", "Share Capital", "1", False, False),
    ("equity", "Reserves and Surplus", "2", False, False),
    ("equity", "Money Received Against Share Warrants", "3", False, False),
    # Share Application Money
    ("share_application", "Share Application Money Pending Allotment", None, False, False),
    # Non-Current Liabilities
    ("non_current_liabilities", "Non-Current Liabilities", None, True, False),
    ("non_current_liabilities", "Long-Term Borrowings", "4", False, False),
    ("non_current_liabilities", "Deferred Tax Liabilities (Net)", "5", False, False),
    ("non_current_liabilities", "Other Long-Term Liabilities", "6", False, False),
    ("non_current_liabilities", "Long-Term Provisions", "7", False, False),
    # Current Liabilities
    ("current_liabilities", "Current Liabilities", None, True, False),
    ("current_liabilities", "Short-Term Borrowings", "8", False, False),
    ("current_liabilities", "Trade Payables", "9", False, False),
    ("current_liabilities", "Other Current Liabilities", "10", False, False),
    ("current_liabilities", "Short-Term Provisions", "11", False, False),
    # Total
    ("equity_and_liabilities", "TOTAL EQUITY AND LIABILITIES", None, False, True),

    # â”€â”€ ASSETS â”€â”€
    ("assets", "ASSETS", None, True, True),
    # Non-Current Assets
    ("non_current_assets", "Non-Current Assets", None, True, False),
    ("non_current_assets", "Property, Plant and Equipment", "12", False, False),
    ("non_current_assets", "Intangible Assets", "13", False, False),
    ("non_current_assets", "Capital Work-in-Progress", None, False, False),
    ("non_current_assets", "Intangible Assets Under Development", None, False, False),
    ("non_current_assets", "Non-Current Investments", "14", False, False),
    ("non_current_assets", "Deferred Tax Assets (Net)", "15", False, False),
    ("non_current_assets", "Long-Term Loans and Advances", "16", False, False),
    ("non_current_assets", "Other Non-Current Assets", "17", False, False),
    # Current Assets
    ("current_assets", "Current Assets", None, True, False),
    ("current_assets", "Current Investments", "18", False, False),
    ("current_assets", "Inventories", "19", False, False),
    ("current_assets", "Trade Receivables", "20", False, False),
    ("current_assets", "Cash and Cash Equivalents", "21", False, False),
    ("current_assets", "Short-Term Loans and Advances", "22", False, False),
    ("current_assets", "Other Current Assets", "23", False, False),
    # Total
    ("assets", "TOTAL ASSETS", None, False, True),
]

SCHEDULE_III_PROFIT_LOSS = [
    ("revenue", "Revenue from Operations", "24", False, False),
    ("revenue", "Other Income", "25", False, False),
    ("revenue", "Total Revenue", None, False, True),
    ("expenses", "Expenses", None, True, True),
    ("expenses", "Cost of Materials Consumed", "26", False, False),
    ("expenses", "Purchases of Stock-in-Trade", "27", False, False),
    ("expenses", "Changes in Inventories of FG, WIP and Stock-in-Trade", "28", False, False),
    ("expenses", "Employee Benefits Expense", "29", False, False),
    ("expenses", "Finance Costs", "30", False, False),
    ("expenses", "Depreciation and Amortisation Expense", "31", False, False),
    ("expenses", "Other Expenses", "32", False, False),
    ("expenses", "Total Expenses", None, False, True),
    ("pbt", "Profit Before Exceptional Items and Tax", None, False, True),
    ("exceptional", "Exceptional Items", None, False, False),
    ("pbt", "Profit Before Tax", None, False, True),
    ("tax", "Tax Expense", None, True, False),
    ("tax", "Current Tax", None, False, False),
    ("tax", "Deferred Tax", None, False, False),
    ("pat", "Profit for the Period", None, False, True),
    ("eps", "Earnings per Equity Share", None, True, False),
    ("eps", "Basic (â‚¹)", None, False, False),
    ("eps", "Diluted (â‚¹)", None, False, False),
]

SCHEDULE_III_CASH_FLOW = [
    ("operating", "A. Cash Flow from Operating Activities", None, True, True),
    ("operating", "Net Profit Before Tax", None, False, False),
    ("operating", "Adjustments for:", None, True, False),
    ("operating", "Depreciation and Amortisation", None, False, False),
    ("operating", "Finance Costs", None, False, False),
    ("operating", "Interest Income", None, False, False),
    ("operating", "Loss / (Profit) on Sale of Assets", None, False, False),
    ("operating", "Operating Profit Before Working Capital Changes", None, False, True),
    ("operating", "Adjustments for Working Capital:", None, True, False),
    ("operating", "(Increase)/Decrease in Trade Receivables", None, False, False),
    ("operating", "(Increase)/Decrease in Inventories", None, False, False),
    ("operating", "(Increase)/Decrease in Other Current Assets", None, False, False),
    ("operating", "Increase/(Decrease) in Trade Payables", None, False, False),
    ("operating", "Increase/(Decrease) in Other Current Liabilities", None, False, False),
    ("operating", "Cash Generated from Operations", None, False, True),
    ("operating", "Income Taxes Paid (Net)", None, False, False),
    ("operating", "Net Cash from Operating Activities (A)", None, False, True),

    ("investing", "B. Cash Flow from Investing Activities", None, True, True),
    ("investing", "Purchase of Property, Plant and Equipment", None, False, False),
    ("investing", "Sale of Property, Plant and Equipment", None, False, False),
    ("investing", "Purchase of Investments", None, False, False),
    ("investing", "Sale / Maturity of Investments", None, False, False),
    ("investing", "Interest Received", None, False, False),
    ("investing", "Net Cash from Investing Activities (B)", None, False, True),

    ("financing", "C. Cash Flow from Financing Activities", None, True, True),
    ("financing", "Proceeds from Borrowings", None, False, False),
    ("financing", "Repayment of Borrowings", None, False, False),
    ("financing", "Finance Costs Paid", None, False, False),
    ("financing", "Dividends Paid", None, False, False),
    ("financing", "Net Cash from Financing Activities (C)", None, False, True),

    ("net", "Net Increase/(Decrease) in Cash (A+B+C)", None, False, True),
    ("net", "Cash and Cash Equivalents at Beginning", None, False, False),
    ("net", "Cash and Cash Equivalents at End", None, False, True),
]

DEFAULT_NOTES = [
    ("1", "Share Capital"),
    ("2", "Reserves and Surplus"),
    ("3", "Money Received Against Share Warrants"),
    ("4", "Long-Term Borrowings"),
    ("5", "Deferred Tax Liabilities (Net)"),
    ("6", "Other Long-Term Liabilities"),
    ("7", "Long-Term Provisions"),
    ("8", "Short-Term Borrowings"),
    ("9", "Trade Payables"),
    ("10", "Other Current Liabilities"),
    ("11", "Short-Term Provisions"),
    ("12", "Property, Plant and Equipment"),
    ("13", "Intangible Assets"),
    ("14", "Non-Current Investments"),
    ("15", "Deferred Tax Assets (Net)"),
    ("16", "Long-Term Loans and Advances"),
    ("17", "Other Non-Current Assets"),
    ("18", "Current Investments"),
    ("19", "Inventories"),
    ("20", "Trade Receivables"),
    ("21", "Cash and Cash Equivalents"),
    ("22", "Short-Term Loans and Advances"),
    ("23", "Other Current Assets"),
    ("24", "Revenue from Operations"),
    ("25", "Other Income"),
    ("26", "Cost of Materials Consumed"),
    ("27", "Purchases of Stock-in-Trade"),
    ("28", "Changes in Inventories of FG, WIP and Stock-in-Trade"),
    ("29", "Employee Benefits Expense"),
    ("30", "Finance Costs"),
    ("31", "Depreciation and Amortisation Expense"),
    ("32", "Other Expenses"),
]

IND_AS_CHANGES_IN_EQUITY = [
    ("equity", "Equity Components", None, True, False),
    ("equity", "Equity Share Capital", "1", False, False),
    ("equity", "Other Equity", "2", False, False),
    ("movements", "Changes During the Year", None, True, False),
    ("movements", "Profit/(Loss) for the Period", None, False, False),
    ("movements", "Other Comprehensive Income", None, False, False),
    ("movements", "Transactions with Owners", None, False, False),
    ("equity", "Closing Equity", None, False, True),
]


def _seed_templates_for_standard(standard_key: str) -> dict:
    if standard_key == STANDARD_IND_AS:
        # Use V2 templates with full id/indent support
        # Convert V2 tuples (id, section, label, note_ref, is_heading, is_total, indent, parent_id)
        # to seed format (section, label, note_ref, is_heading, is_total)
        def _v2_to_seed(v2_items):
            return [(item[1], item[2], item[3], item[4], item[5]) for item in v2_items]

        # Build notes list from NOTES_CONFIG
        v2_notes = [(n["note_number"], n["title"]) for n in NOTES_CONFIG]

        return {
            "balance_sheet": _v2_to_seed(IND_AS_BALANCE_SHEET_V2),
            "profit_loss": _v2_to_seed(IND_AS_PROFIT_LOSS_V2),
            "cash_flow": _v2_to_seed(IND_AS_CASH_FLOW_V2),
            "changes_in_equity": _v2_to_seed(IND_AS_CHANGES_IN_EQUITY_V2),
            "notes": v2_notes,
            # Store V2 metadata for frontend consumption
            "v2_metadata": {
                "balance_sheet": IND_AS_BALANCE_SHEET_V2,
                "profit_loss": IND_AS_PROFIT_LOSS_V2,
                "cash_flow": IND_AS_CASH_FLOW_V2,
                "changes_in_equity": IND_AS_CHANGES_IN_EQUITY_V2,
                "notes_config": NOTES_CONFIG,
                "note_statement_map": NOTE_STATEMENT_MAP,
            },
        }
    return {
        "balance_sheet": SCHEDULE_III_BALANCE_SHEET,
        "profit_loss": SCHEDULE_III_PROFIT_LOSS,
        "cash_flow": SCHEDULE_III_CASH_FLOW,
        "changes_in_equity": None,
        "notes": DEFAULT_NOTES,
    }


@router.post("/periods/{period_id}/seed")
def seed_period(
    period_id: int,
    standard: Optional[str] = Query(None, description="schedule_iii | ind_as"),
    force: bool = Query(False, description="Replace existing seeded template rows for this period"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Populate a financial period with default statement templates and notes."""
    period = db.query(FinancialPeriod).filter(FinancialPeriod.id == period_id).first()
    if not period:
        raise HTTPException(404, "Period not found")

    try:
        standard_key = normalize_financial_standard(standard or basis_to_standard(period.financial_basis))
    except ValueError as e:
        raise HTTPException(400, str(e))

    # Check if already seeded
    existing = db.query(FinancialLineItem).filter(FinancialLineItem.period_id == period_id).count()
    if existing > 0:
        if not force:
            raise HTTPException(
                400,
                "Period already has line items. Re-seed with force=true to replace existing template.",
            )
        db.query(FinancialAnnexure).filter(FinancialAnnexure.period_id == period_id).delete(synchronize_session=False)
        db.query(FinancialNote).filter(FinancialNote.period_id == period_id).delete(synchronize_session=False)
        db.query(FinancialLineItem).filter(FinancialLineItem.period_id == period_id).delete(synchronize_session=False)

    templates = _seed_templates_for_standard(standard_key)
    statement_templates = {
        "balance_sheet": templates["balance_sheet"],
        "profit_loss": templates["profit_loss"],
        "cash_flow": templates["cash_flow"],
    }
    if templates["changes_in_equity"]:
        statement_templates["changes_in_equity"] = templates["changes_in_equity"]

    line_items_seeded = 0
    v2_meta = templates.get("v2_metadata")

    for statement, rows in statement_templates.items():
        # Build V2 lookup if available
        v2_items = list((v2_meta or {}).get(statement) or [])
        v2_lookup = {}
        if v2_items:
            for v2_item in v2_items:
                # v2_item: (id, section, label, note_ref, is_heading, is_total, indent, parent_id)
                key = (v2_item[1], v2_item[2])  # (section, label)
                v2_lookup[key] = {
                    "item_id": v2_item[0],
                    "indent": v2_item[6],
                    "parent_id": v2_item[7],
                }

        order = 0
        for idx, (section, label, note_ref, is_heading, is_total) in enumerate(rows):
            order += 10
            extra = {}
            # Attach V2 metadata if available
            v2_info = None
            if idx < len(v2_items):
                v2_item = v2_items[idx]
                if v2_item[1] == section and v2_item[2] == label:
                    v2_info = {
                        "item_id": v2_item[0],
                        "indent": v2_item[6],
                        "parent_id": v2_item[7],
                    }
            if not v2_info:
                v2_info = v2_lookup.get((section, label))
            if v2_info:
                extra = {
                    "item_id": v2_info["item_id"],
                    "indent": v2_info["indent"],
                    "parent_id": v2_info["parent_id"],
                }
            db.add(FinancialLineItem(
                period_id=period_id,
                statement=statement,
                section=section,
                label=label,
                note_ref=note_ref,
                is_heading=is_heading,
                is_total=is_total,
                display_order=order,
                extra=extra if extra else None,
            ))
            line_items_seeded += 1

    # Default notes â€” with table_format from NOTES_CONFIG if available
    default_notes = templates["notes"]
    notes_config_lookup = {}
    note_statement_map = {}
    line_label_by_id: dict[str, str] = {}
    if v2_meta and "notes_config" in v2_meta:
        for nc in v2_meta["notes_config"]:
            notes_config_lookup[nc["note_number"]] = nc
    if v2_meta and "note_statement_map" in v2_meta:
        note_statement_map = v2_meta["note_statement_map"]
    if v2_meta:
        for statement in ("balance_sheet", "profit_loss", "cash_flow", "changes_in_equity"):
            for v2_item in (v2_meta.get(statement) or []):
                line_label_by_id[str(v2_item[0])] = str(v2_item[2])

    for idx, (num, title) in enumerate(default_notes):
        note_number = str(num)
        nc = notes_config_lookup.get(note_number, {})
        link_cfg = note_statement_map.get(note_number, {})
        content_type = str(nc.get("content_type") or "table")
        default_text = str(nc.get("default_text") or "")
        line_ids = [str(v) for v in (link_cfg.get("line_ids") or [])]
        line_labels = [line_label_by_id[line_id] for line_id in line_ids if line_id in line_label_by_id]
        table_data = [{"label": "Particulars", "current": 0, "previous": 0}] if content_type == "table" else None
        extra = {}
        if nc:
            extra = {
                "note_type": nc.get("note_type"),
                "has_movement": nc.get("has_movement", False),
                "table_format": nc.get("table_format"),
                "statement": nc.get("statement"),
                "note_identifier": f"INDAS-N{note_number}",
                "statement_link": {
                    "statement": link_cfg.get("statement") or nc.get("statement"),
                    "line_ids": line_ids,
                    "line_labels": line_labels,
                    "primary_line_id": line_ids[0] if line_ids else None,
                    "primary_line_label": line_labels[0] if line_labels else None,
                },
            }
        db.add(FinancialNote(
            period_id=period_id, note_number=note_number, title=title,
            content_type=content_type,
            text_content=default_text if content_type == "text" else None,
            table_data=table_data,
            display_order=(idx + 1) * 10,
            note_type=nc.get("note_type"),
            extra=extra if extra else None,
        ))

    db.commit()
    return {
        "detail": f"Seeded {line_items_seeded} line items and {len(default_notes)} notes.",
        "standard": standard_key,
        "replaced_existing": force and existing > 0,
    }


@router.get("/statement-config")
def get_statement_config(
    standard: str = Query("ind_as", description="schedule_iii | ind_as"),
    compact: bool = Query(False, description="Return lightweight notes payload without full table formats"),
    current_user=Depends(get_current_user),
):
    """Return the full statement configuration (V2 templates, notes config,
    note-to-statement mapping) for the frontend to render financial statements
    with correct headings, sub-headings, indentation, and note references."""
    from app.modules.finance_reporting.services.statement_config import (
        get_statement_templates,
        NOTE_STATEMENT_MAP,
        CASH_FLOW_LINE_MAPPING,
    )
    try:
        standard_key = normalize_financial_standard(standard)
    except ValueError as e:
        raise HTTPException(400, str(e))

    templates = get_statement_templates(standard_key)

    # Convert tuples to dicts for JSON serialization
    def _serialize_items(items):
        return [
            {
                "id": item[0],
                "section": item[1],
                "label": item[2],
                "note_ref": item[3],
                "is_heading": item[4],
                "is_total": item[5],
                "indent": item[6],
                "parent_id": item[7],
            }
            for item in items
        ]

    notes_payload = templates["notes"]
    if compact:
        minimal_notes = []
        for note in templates["notes"]:
            if isinstance(note, dict):
                minimal_notes.append({
                    "note_number": note.get("note_number"),
                    "title": note.get("title"),
                    "statement": note.get("statement"),
                })
            elif isinstance(note, (list, tuple)) and len(note) >= 2:
                minimal_notes.append({
                    "note_number": str(note[0]),
                    "title": str(note[1]),
                    "statement": None,
                })
        notes_payload = minimal_notes

    return {
        "standard": standard_key,
        "balance_sheet": _serialize_items(templates["balance_sheet"]),
        "profit_loss": _serialize_items(templates["profit_loss"]),
        "cash_flow": _serialize_items(templates["cash_flow"]),
        "changes_in_equity": _serialize_items(templates["changes_in_equity"]),
        "notes": notes_payload,
        "note_statement_map": templates["note_statement_map"],
        "cash_flow_line_mapping": templates["cash_flow_line_mapping"],
    }







