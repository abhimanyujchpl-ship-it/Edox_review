from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func as sqlfunc, case, and_, or_, literal
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.core.company_scope import get_company_scope_ids
from app.models.voucher import (
    VoucherHeader,
    VoucherLedgerLine,
    VoucherInventoryLine,
    VoucherTaxLine,
    VoucherCostAllocation,
)
from app.models.company import Company
from app.models.masters import LedgerMaster, StockItemMaster
from app.models.sync import SyncRun
from app.schemas.sync import (
    VoucherHeaderOut, VoucherDetailOut, VoucherLedgerLineOut,
    VoucherInventoryLineOut, VoucherTaxLineOut, VoucherCostAllocationOut,
    DashboardStats, SyncRunOut
)
from typing import List, Optional
from datetime import date

router = APIRouter(prefix="/api/reports", tags=["Reports"])


def _apply_voucher_type_filter(query, voucher_type: Optional[str]):
    """Apply voucher type filter with logical grouping for common registers."""
    if not voucher_type:
        return query
    vt = voucher_type.strip()
    if not vt:
        return query
    lower_vt = vt.lower()
    if lower_vt == "sales":
        return query.filter(VoucherHeader.voucher_type.ilike("Sales%"))
    if lower_vt == "purchase":
        return query.filter(VoucherHeader.voucher_type.ilike("Purchase%"))
    return query.filter(VoucherHeader.voucher_type == vt)


def _resolve_company_scope(
    db: Session,
    company_id: Optional[int],
    branch_company_id: Optional[int] = None,
) -> list[int]:
    if branch_company_id:
        branch_id = int(branch_company_id)
        branch = db.query(Company.id).filter(Company.id == branch_id).first()
        if not branch:
            raise HTTPException(status_code=404, detail="Selected branch company not found")
        if company_id:
            scoped_ids = get_company_scope_ids(db, int(company_id), active_only=False)
            if scoped_ids and branch_id not in scoped_ids:
                raise HTTPException(status_code=400, detail="Selected branch does not belong to the chosen reporting entity")
        return [branch_id]
    if not company_id:
        return []
    return get_company_scope_ids(db, int(company_id), active_only=False)


def _apply_company_scope_filter(
    query,
    db: Session,
    company_id: Optional[int],
    company_column,
    branch_company_id: Optional[int] = None,
):
    company_ids = _resolve_company_scope(db, company_id, branch_company_id=branch_company_id)
    if not company_ids:
        return query
    return query.filter(company_column.in_(company_ids))


@router.get("/dashboard", response_model=DashboardStats)
def dashboard_stats(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    if company_id:
        company_ids = _resolve_company_scope(db, company_id, branch_company_id=branch_company_id)
        total_companies = len(company_ids)
        active_companies = db.query(sqlfunc.count(Company.id)).filter(
            Company.id.in_(company_ids), Company.is_active == True
        ).scalar() or 0
        total_vouchers = db.query(sqlfunc.count(VoucherHeader.id)).filter(VoucherHeader.company_id.in_(company_ids)).scalar() or 0
        total_ledgers = db.query(sqlfunc.count(LedgerMaster.id)).filter(LedgerMaster.company_id.in_(company_ids)).scalar() or 0
        total_stock = db.query(sqlfunc.count(StockItemMaster.id)).filter(StockItemMaster.company_id.in_(company_ids)).scalar() or 0
        last_sync_row = db.query(SyncRun).filter(
            SyncRun.status == "success", SyncRun.company_id.in_(company_ids)
        ).order_by(SyncRun.finished_at.desc()).first()
        recent = db.query(SyncRun).filter(SyncRun.company_id.in_(company_ids)).order_by(SyncRun.id.desc()).limit(10).all()
        type_counts = dict(
            db.query(VoucherHeader.voucher_type, sqlfunc.count(VoucherHeader.id))
            .filter(VoucherHeader.company_id.in_(company_ids))
            .group_by(VoucherHeader.voucher_type).all()
        )
    else:
        total_companies = db.query(sqlfunc.count(Company.id)).scalar() or 0
        active_companies = db.query(sqlfunc.count(Company.id)).filter(Company.is_active == True).scalar() or 0
        total_vouchers = db.query(sqlfunc.count(VoucherHeader.id)).scalar() or 0
        total_ledgers = db.query(sqlfunc.count(LedgerMaster.id)).scalar() or 0
        total_stock = db.query(sqlfunc.count(StockItemMaster.id)).scalar() or 0
        last_sync_row = db.query(SyncRun).filter(SyncRun.status == "success").order_by(SyncRun.finished_at.desc()).first()
        recent = db.query(SyncRun).order_by(SyncRun.id.desc()).limit(10).all()
        type_counts = dict(
            db.query(VoucherHeader.voucher_type, sqlfunc.count(VoucherHeader.id))
            .group_by(VoucherHeader.voucher_type).all()
        )

    last_sync = last_sync_row.finished_at if last_sync_row else None

    return DashboardStats(
        total_companies=total_companies,
        active_companies=active_companies,
        total_vouchers=total_vouchers,
        total_ledgers=total_ledgers,
        total_stock_items=total_stock,
        last_sync=last_sync,
        recent_syncs=[SyncRunOut.model_validate(s) for s in recent],
        voucher_type_counts=type_counts,
    )


@router.get("/vouchers", response_model=dict)
def list_vouchers(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    party_name: Optional[str] = None,
    voucher_number: Optional[str] = None,
    amount_min: Optional[float] = None,
    amount_max: Optional[float] = None,
    einvoice_status: Optional[str] = None,
    ewaybill_status: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(VoucherHeader)
    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)
    q = _apply_voucher_type_filter(q, voucher_type)
    if party_name:
        q = q.filter(VoucherHeader.party_name.ilike(f"%{party_name}%"))
    if voucher_number:
        q = q.filter(VoucherHeader.voucher_number.ilike(f"%{voucher_number}%"))
    if amount_min is not None:
        q = q.filter(VoucherHeader.amount >= amount_min)
    if amount_max is not None:
        q = q.filter(VoucherHeader.amount <= amount_max)
    if einvoice_status == "has_irn":
        q = q.filter(VoucherHeader.irn.isnot(None))
    elif einvoice_status == "no_irn":
        q = q.filter(VoucherHeader.irn.is_(None))
    if ewaybill_status == "has_eway":
        q = q.filter(VoucherHeader.eway_bill_number.isnot(None))
    elif ewaybill_status == "no_eway":
        q = q.filter(VoucherHeader.eway_bill_number.is_(None))
    if search:
        q = q.filter(
            (VoucherHeader.party_name.ilike(f"%{search}%")) |
            (VoucherHeader.voucher_number.ilike(f"%{search}%")) |
            (VoucherHeader.narration.ilike(f"%{search}%"))
        )

    total = q.count()
    items = q.order_by(VoucherHeader.voucher_date.desc(), VoucherHeader.id.desc()) \
        .offset((page - 1) * page_size).limit(page_size).all()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [VoucherHeaderOut.model_validate(v) for v in items]
    }


@router.get("/vouchers/{voucher_id}", response_model=VoucherDetailOut)
def voucher_detail(
    voucher_id: int,
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(VoucherHeader).filter(VoucherHeader.id == voucher_id)
    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    header = q.first()
    if not header:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Voucher not found")

    ledger_lines = db.query(VoucherLedgerLine).filter(VoucherLedgerLine.voucher_id == voucher_id).all()
    inv_lines = db.query(VoucherInventoryLine).filter(VoucherInventoryLine.voucher_id == voucher_id).all()
    tax_lines = db.query(VoucherTaxLine).filter(VoucherTaxLine.voucher_id == voucher_id).all()
    cost_allocations = (
        db.query(VoucherCostAllocation)
        .filter(VoucherCostAllocation.voucher_id == voucher_id)
        .order_by(VoucherCostAllocation.id.asc())
        .all()
    )

    return VoucherDetailOut(
        header=VoucherHeaderOut.model_validate(header),
        ledger_lines=[VoucherLedgerLineOut.model_validate(l) for l in ledger_lines],
        inventory_lines=[VoucherInventoryLineOut.model_validate(i) for i in inv_lines],
        tax_lines=[VoucherTaxLineOut.model_validate(t) for t in tax_lines],
        cost_allocations=[VoucherCostAllocationOut.model_validate(c) for c in cost_allocations],
    )


@router.get("/sales-summary")
def sales_summary(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(
        VoucherHeader.party_name,
        sqlfunc.count(VoucherHeader.id).label("count"),
        sqlfunc.sum(VoucherHeader.amount).label("total_amount"),
    ).filter(VoucherHeader.voucher_type.ilike("Sales%"))

    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    rows = q.group_by(VoucherHeader.party_name).order_by(sqlfunc.sum(VoucherHeader.amount).desc()).all()
    return [{"party_name": r[0], "count": r[1], "total_amount": float(r[2] or 0)} for r in rows]


@router.get("/purchase-summary")
def purchase_summary(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(
        VoucherHeader.party_name,
        sqlfunc.count(VoucherHeader.id).label("count"),
        sqlfunc.sum(VoucherHeader.amount).label("total_amount"),
    ).filter(VoucherHeader.voucher_type.ilike("Purchase%"))

    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    rows = q.group_by(VoucherHeader.party_name).order_by(sqlfunc.sum(VoucherHeader.amount).desc()).all()
    return [{"party_name": r[0], "count": r[1], "total_amount": float(r[2] or 0)} for r in rows]


@router.get("/item-summary")
def item_summary(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(
        VoucherInventoryLine.item_name,
        sqlfunc.sum(VoucherInventoryLine.quantity).label("total_qty"),
        sqlfunc.sum(VoucherInventoryLine.amount).label("total_amount"),
        sqlfunc.count(VoucherInventoryLine.id).label("line_count"),
    ).join(VoucherHeader, VoucherHeader.id == VoucherInventoryLine.voucher_id)

    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)
    q = _apply_voucher_type_filter(q, voucher_type)

    rows = q.group_by(VoucherInventoryLine.item_name).order_by(sqlfunc.sum(VoucherInventoryLine.amount).desc()).all()
    return [{"item_name": r[0], "total_qty": float(r[1] or 0), "total_amount": float(r[2] or 0), "line_count": r[3]} for r in rows]


@router.get("/tax-summary")
def tax_summary(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(
        VoucherTaxLine.tax_type,
        VoucherTaxLine.tax_rate,
        sqlfunc.sum(VoucherTaxLine.taxable_amount).label("total_taxable"),
        sqlfunc.sum(VoucherTaxLine.tax_amount).label("total_tax"),
        sqlfunc.count(VoucherTaxLine.id).label("count"),
    ).join(VoucherHeader, VoucherHeader.id == VoucherTaxLine.voucher_id)

    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    rows = q.group_by(VoucherTaxLine.tax_type, VoucherTaxLine.tax_rate) \
        .order_by(VoucherTaxLine.tax_type, VoucherTaxLine.tax_rate).all()

    return [{
        "tax_type": r[0], "tax_rate": float(r[1] or 0),
        "total_taxable": float(r[2] or 0), "total_tax": float(r[3] or 0), "count": r[4]
    } for r in rows]


@router.get("/einvoice-status")
def einvoice_status_report(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(VoucherHeader).filter(
        or_(
            VoucherHeader.voucher_type.ilike("Sales%"),
            VoucherHeader.voucher_type == "Debit Note",
        )
    )
    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    total = q.count()
    items = q.order_by(VoucherHeader.voucher_date.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": [VoucherHeaderOut.model_validate(v) for v in items]
    }


@router.get("/ewaybill-status")
def ewaybill_status_report(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(VoucherHeader).filter(
        or_(
            VoucherHeader.voucher_type.ilike("Sales%"),
            VoucherHeader.voucher_type.ilike("Purchase%"),
            VoucherHeader.voucher_type == "Delivery Note",
            VoucherHeader.voucher_type == "Receipt Note",
        )
    )
    q = _apply_company_scope_filter(q, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    total = q.count()
    items = q.order_by(VoucherHeader.voucher_date.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": [VoucherHeaderOut.model_validate(v) for v in items]
    }


@router.get("/book-data")
def book_data(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    voucher_type: Optional[str] = None,
    account_search: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    if page < 1:
        page = 1
    if page_size not in (50, 100, 250, 500):
        page_size = 50

    base = db.query(
        VoucherLedgerLine.id.label("line_id"),
        VoucherHeader.id.label("voucher_id"),
        VoucherHeader.voucher_date,
        VoucherHeader.voucher_number,
        VoucherHeader.voucher_type,
        VoucherHeader.party_name,
        VoucherHeader.narration,
        VoucherHeader.reference_number,
        Company.id.label("company_id"),
        Company.display_name.label("company_name"),
        VoucherLedgerLine.ledger_name.label("account_name"),
        VoucherLedgerLine.amount.label("line_amount"),
        VoucherLedgerLine.is_debit,
        LedgerMaster.primary_group.label("account_group"),
    ).join(
        VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id
    ).join(
        Company, Company.id == VoucherHeader.company_id
    ).outerjoin(
        LedgerMaster,
        and_(
            LedgerMaster.company_id == VoucherHeader.company_id,
            sqlfunc.lower(sqlfunc.trim(LedgerMaster.name)) == sqlfunc.lower(sqlfunc.trim(VoucherLedgerLine.ledger_name)),
        ),
    )

    base = _apply_company_scope_filter(base, db, company_id, VoucherHeader.company_id, branch_company_id=branch_company_id)
    if date_from:
        base = base.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        base = base.filter(VoucherHeader.voucher_date <= date_to)
    base = _apply_voucher_type_filter(base, voucher_type)
    if account_search:
        base = base.filter(VoucherLedgerLine.ledger_name.ilike(f"%{account_search}%"))
    if search:
        base = base.filter(
            or_(
                VoucherHeader.party_name.ilike(f"%{search}%"),
                VoucherHeader.voucher_number.ilike(f"%{search}%"),
                VoucherHeader.narration.ilike(f"%{search}%"),
                VoucherHeader.reference_number.ilike(f"%{search}%"),
                VoucherLedgerLine.ledger_name.ilike(f"%{search}%"),
            )
        )

    total = base.count()

    rows = base.order_by(
        VoucherHeader.voucher_date.desc(),
        VoucherHeader.id.desc(),
        VoucherLedgerLine.id.asc(),
    ).offset((page - 1) * page_size).limit(page_size).all()

    totals_row = base.with_entities(
        sqlfunc.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)),
        sqlfunc.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)),
    ).first()
    total_dr = float(totals_row[0] or 0)
    total_cr = float(totals_row[1] or 0)

    items = []
    for r in rows:
        amount = float(r.line_amount or 0)
        items.append({
            "line_id": r.line_id,
            "voucher_id": r.voucher_id,
            "voucher_date": r.voucher_date.isoformat() if r.voucher_date else None,
            "voucher_number": r.voucher_number,
            "voucher_type": r.voucher_type,
            "party_name": r.party_name,
            "narration": r.narration,
            "reference_number": r.reference_number,
            "company_id": r.company_id,
            "company_name": r.company_name,
            "account_name": r.account_name,
            "account_group": r.account_group,
            "dr_amount": amount if r.is_debit else 0.0,
            "cr_amount": amount if not r.is_debit else 0.0,
        })

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "totals": {"dr_amount": total_dr, "cr_amount": total_cr},
        "items": items,
    }


@router.get("/ledgers")
def list_ledgers(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(LedgerMaster)
    q = _apply_company_scope_filter(q, db, company_id, LedgerMaster.company_id, branch_company_id=branch_company_id)
    if search:
        q = q.filter(LedgerMaster.name.ilike(f"%{search}%"))
    total = q.count()
    items = q.order_by(LedgerMaster.name).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": [{
            "id": l.id, "name": l.name, "parent": l.parent,
            "primary_group": l.primary_group, "gstin": l.gstin,
            "opening_balance": float(l.opening_balance or 0),
            "closing_balance": float(l.closing_balance or 0),
        } for l in items]
    }


@router.get("/ledgers/{ledger_id}/register")
def ledger_register(
    ledger_id: int,
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    """
    Tally-style ledger register for one ledger:
    - voucher-wise Dr / Cr rows
    - running balance
    - counterpart particulars from same voucher
    """
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 1
    if page_size > 1000:
        page_size = 1000

    ledger_q = db.query(LedgerMaster).filter(LedgerMaster.id == ledger_id)
    if company_id:
        ledger_q = _apply_company_scope_filter(
            ledger_q,
            db,
            company_id,
            LedgerMaster.company_id,
            branch_company_id=branch_company_id,
        )
    ledger = ledger_q.first()
    if not ledger:
        raise HTTPException(status_code=404, detail="Ledger not found")

    ledger_name = (ledger.name or "").strip()
    if not ledger_name:
        raise HTTPException(status_code=400, detail="Ledger name is empty")

    ledger_name_norm = ledger_name.lower()
    ledger_match_expr = sqlfunc.lower(sqlfunc.trim(VoucherLedgerLine.ledger_name)) == ledger_name_norm
    movement_expr = case(
        (VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount),
        else_=-VoucherLedgerLine.amount,
    )

    base_filters = [
        VoucherHeader.company_id == ledger.company_id,
        VoucherHeader.is_cancelled == False,
        ledger_match_expr,
    ]
    if date_from:
        base_filters.append(VoucherHeader.voucher_date >= date_from)
    if date_to:
        base_filters.append(VoucherHeader.voucher_date <= date_to)

    opening_balance = float(ledger.opening_balance or 0)
    opening_for_range = opening_balance
    if date_from:
        pre_range_delta = (
            db.query(sqlfunc.sum(movement_expr))
            .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
            .filter(
                VoucherHeader.company_id == ledger.company_id,
                VoucherHeader.is_cancelled == False,
                ledger_match_expr,
                VoucherHeader.voucher_date < date_from,
            )
            .scalar()
        )
        opening_for_range += float(pre_range_delta or 0)

    total_entries = (
        db.query(sqlfunc.count(VoucherLedgerLine.id))
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(*base_filters)
        .scalar()
        or 0
    )

    totals_row = (
        db.query(
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == True, VoucherLedgerLine.amount), else_=0)),
            sqlfunc.sum(case((VoucherLedgerLine.is_debit == False, VoucherLedgerLine.amount), else_=0)),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(*base_filters)
        .first()
    )
    total_dr = float((totals_row[0] if totals_row else 0) or 0)
    total_cr = float((totals_row[1] if totals_row else 0) or 0)

    rows = (
        db.query(
            VoucherLedgerLine.id.label("line_id"),
            VoucherLedgerLine.voucher_id.label("voucher_id"),
            VoucherHeader.voucher_date.label("voucher_date"),
            VoucherHeader.voucher_number.label("voucher_number"),
            VoucherHeader.voucher_type.label("voucher_type"),
            VoucherHeader.party_name.label("party_name"),
            VoucherHeader.narration.label("narration"),
            VoucherLedgerLine.amount.label("amount"),
            VoucherLedgerLine.is_debit.label("is_debit"),
            (
                sqlfunc.sum(movement_expr)
                .over(order_by=(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherLedgerLine.id.asc()))
                + literal(opening_for_range)
            ).label("running_balance"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(*base_filters)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherLedgerLine.id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    voucher_ids = sorted({int(r.voucher_id) for r in rows if r.voucher_id is not None})
    counterpart_by_voucher: dict[int, str] = {}
    if voucher_ids:
        all_lines = (
            db.query(
                VoucherLedgerLine.voucher_id,
                VoucherLedgerLine.ledger_name,
            )
            .filter(VoucherLedgerLine.voucher_id.in_(voucher_ids))
            .order_by(VoucherLedgerLine.voucher_id.asc(), VoucherLedgerLine.id.asc())
            .all()
        )
        bucket: dict[int, list[str]] = {}
        for line in all_lines:
            vid = int(line.voucher_id)
            other_name = (line.ledger_name or "").strip()
            if not other_name:
                continue
            if other_name.lower() == ledger_name_norm:
                continue
            arr = bucket.setdefault(vid, [])
            if other_name not in arr:
                arr.append(other_name)
        counterpart_by_voucher = {vid: ", ".join(names) for vid, names in bucket.items()}

    items = []
    for r in rows:
        amount = float(r.amount or 0)
        running_balance = float(r.running_balance or 0)
        items.append({
            "line_id": int(r.line_id),
            "voucher_id": int(r.voucher_id),
            "voucher_date": r.voucher_date.isoformat() if r.voucher_date else None,
            "voucher_number": r.voucher_number,
            "voucher_type": r.voucher_type,
            "party_name": r.party_name,
            "narration": r.narration,
            "particulars": counterpart_by_voucher.get(int(r.voucher_id)) or r.party_name or "",
            "dr_amount": amount if bool(r.is_debit) else 0.0,
            "cr_amount": amount if not bool(r.is_debit) else 0.0,
            "running_balance": running_balance,
            "running_side": "Dr" if running_balance >= 0 else "Cr",
        })

    last_running = float(items[-1]["running_balance"]) if items else opening_for_range
    return {
        "ledger": {
            "id": int(ledger.id),
            "name": ledger.name,
            "parent": ledger.parent,
            "primary_group": ledger.primary_group,
            "opening_balance": opening_balance,
            "closing_balance_master": float(ledger.closing_balance or 0),
        },
        "filters": {
            "company_id": int(ledger.company_id),
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "page": page,
            "page_size": page_size,
        },
        "total_entries": int(total_entries),
        "totals": {
            "dr_amount": total_dr,
            "cr_amount": total_cr,
            "net_movement": total_dr - total_cr,
            "opening_for_range": opening_for_range,
            "closing_for_range": last_running,
        },
        "items": items,
    }


@router.get("/stock-items")
def list_stock_items(
    company_id: Optional[int] = None,
    branch_company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    q = db.query(StockItemMaster)
    q = _apply_company_scope_filter(q, db, company_id, StockItemMaster.company_id, branch_company_id=branch_company_id)
    if search:
        q = q.filter(StockItemMaster.name.ilike(f"%{search}%"))
    total = q.count()
    items = q.order_by(StockItemMaster.name).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": [{
            "id": s.id, "name": s.name, "parent": s.parent,
            "category": s.category, "hsn_code": s.hsn_code,
            "base_unit": s.base_unit, "gst_rate": float(s.gst_rate or 0),
        } for s in items]
    }
