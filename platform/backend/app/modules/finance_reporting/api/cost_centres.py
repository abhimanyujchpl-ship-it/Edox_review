from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case
from sqlalchemy import func as sqlfunc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_roles
from app.models.financial import FinancialPeriod
from app.models.masters import CostCentreMaster, CostCategoryMaster
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin
from app.models.voucher import VoucherCostAllocation, VoucherHeader, VoucherLedgerLine

router = APIRouter(prefix="/api/cost-centres", tags=["Cost Centres"])


def _resolve_period_range(
    db: Session,
    company_id: int,
    period_id: Optional[int],
    date_from: Optional[date],
    date_to: Optional[date],
) -> tuple[Optional[date], Optional[date]]:
    if period_id is None:
        return date_from, date_to

    period = (
        db.query(FinancialPeriod)
        .filter(
            FinancialPeriod.id == period_id,
            FinancialPeriod.company_id == company_id,
        )
        .first()
    )
    if not period:
        raise HTTPException(status_code=404, detail="Financial period not found for company")
    return period.start_date, period.end_date


def _validate_scope_dimensions(
    db: Session,
    *,
    company_id: int,
    branch_id: Optional[int],
    entity_gstin_id: Optional[int],
    entity_book_id: Optional[int],
) -> None:
    if branch_id is not None:
        branch_exists = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
            .first()
        )
        if not branch_exists:
            raise HTTPException(status_code=400, detail="branch_id does not belong to selected entity")

    if entity_gstin_id is not None:
        gstin_exists = (
            db.query(EntityGstin.id)
            .filter(EntityGstin.id == entity_gstin_id, EntityGstin.entity_id == company_id)
            .first()
        )
        if not gstin_exists:
            raise HTTPException(status_code=400, detail="entity_gstin_id does not belong to selected entity")

    if entity_book_id is not None:
        book_exists = (
            db.query(EntityBook.id)
            .filter(EntityBook.id == entity_book_id, EntityBook.entity_id == company_id)
            .first()
        )
        if not book_exists:
            raise HTTPException(status_code=400, detail="entity_book_id does not belong to selected entity")


def _apply_voucher_scope_filters(
    query,
    *,
    branch_id: Optional[int],
    entity_gstin_id: Optional[int],
    entity_book_id: Optional[int],
):
    if branch_id is not None:
        query = query.filter(VoucherHeader.branch_id == branch_id)
    if entity_gstin_id is not None:
        query = query.filter(VoucherHeader.entity_gstin_id == entity_gstin_id)
    if entity_book_id is not None:
        query = query.filter(VoucherHeader.entity_book_id == entity_book_id)
    return query


@router.get("/masters")
def list_cost_centre_masters(
    company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 1
    if page_size > 1000:
        page_size = 1000

    q = db.query(CostCentreMaster)
    if company_id is not None:
        q = q.filter(CostCentreMaster.company_id == company_id)
    if search:
        q = q.filter(CostCentreMaster.name.ilike(f"%{search}%"))

    total = q.count()
    items = (
        q.order_by(CostCentreMaster.name.asc(), CostCentreMaster.id.asc())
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
                "id": int(item.id),
                "company_id": int(item.company_id),
                "name": item.name,
                "parent": item.parent,
                "category": item.category,
            }
            for item in items
        ],
    }


@router.get("/categories")
def list_cost_categories(
    company_id: Optional[int] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 1
    if page_size > 1000:
        page_size = 1000

    q = db.query(CostCategoryMaster)
    if company_id is not None:
        q = q.filter(CostCategoryMaster.company_id == company_id)
    if search:
        q = q.filter(CostCategoryMaster.name.ilike(f"%{search}%"))

    total = q.count()
    items = (
        q.order_by(CostCategoryMaster.name.asc(), CostCategoryMaster.id.asc())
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
                "id": int(item.id),
                "company_id": int(item.company_id),
                "name": item.name,
                "parent": item.parent,
            }
            for item in items
        ],
    }


@router.get("/voucher/{voucher_id}")
def voucher_cost_allocations(
    voucher_id: int,
    company_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    voucher_q = db.query(VoucherHeader).filter(VoucherHeader.id == voucher_id)
    if company_id is not None:
        voucher_q = voucher_q.filter(VoucherHeader.company_id == company_id)
    voucher = voucher_q.first()
    if not voucher:
        raise HTTPException(status_code=404, detail="Voucher not found")

    allocations = (
        db.query(VoucherCostAllocation)
        .filter(VoucherCostAllocation.voucher_id == voucher_id)
        .order_by(VoucherCostAllocation.id.asc())
        .all()
    )
    total_dr = sum(float(a.amount or 0) for a in allocations if bool(a.is_debit))
    total_cr = sum(float(a.amount or 0) for a in allocations if not bool(a.is_debit))

    return {
        "voucher": {
            "id": int(voucher.id),
            "company_id": int(voucher.company_id),
            "voucher_number": voucher.voucher_number,
            "voucher_type": voucher.voucher_type,
            "voucher_date": voucher.voucher_date.isoformat() if voucher.voucher_date else None,
        },
        "totals": {
            "dr_amount": total_dr,
            "cr_amount": total_cr,
            "net_amount": total_dr - total_cr,
        },
        "items": [
            {
                "id": int(a.id),
                "ledger_name": a.ledger_name,
                "cost_centre_name": a.cost_centre_name,
                "category_name": a.category_name,
                "amount": float(a.amount or 0),
                "is_debit": bool(a.is_debit),
                "source_path": a.source_path,
                "source_line_index": a.source_line_index,
            }
            for a in allocations
        ],
    }


@router.get("/allocations")
def list_cost_centre_allocations(
    company_id: int,
    period_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    cost_centre: Optional[str] = None,
    ledger_name: Optional[str] = None,
    page: int = 1,
    page_size: int = 100,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 1
    if page_size > 1000:
        page_size = 1000

    date_from, date_to = _resolve_period_range(db, company_id, period_id, date_from, date_to)
    _validate_scope_dimensions(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    q = (
        db.query(
            VoucherCostAllocation.id.label("id"),
            VoucherCostAllocation.voucher_id.label("voucher_id"),
            VoucherCostAllocation.ledger_name.label("ledger_name"),
            VoucherCostAllocation.cost_centre_name.label("cost_centre_name"),
            VoucherCostAllocation.category_name.label("category_name"),
            VoucherCostAllocation.amount.label("amount"),
            VoucherCostAllocation.is_debit.label("is_debit"),
            VoucherCostAllocation.source_path.label("source_path"),
            VoucherCostAllocation.source_line_index.label("source_line_index"),
            VoucherHeader.voucher_date.label("voucher_date"),
            VoucherHeader.voucher_number.label("voucher_number"),
            VoucherHeader.voucher_type.label("voucher_type"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherCostAllocation.voucher_id)
        .filter(VoucherCostAllocation.company_id == company_id)
    )
    q = _apply_voucher_scope_filters(
        q,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)
    if cost_centre:
        q = q.filter(VoucherCostAllocation.cost_centre_name.ilike(f"%{cost_centre}%"))
    if ledger_name:
        q = q.filter(VoucherCostAllocation.ledger_name.ilike(f"%{ledger_name}%"))

    total = q.count()
    total_row = q.with_entities(
        sqlfunc.sum(case((VoucherCostAllocation.is_debit == True, VoucherCostAllocation.amount), else_=0)),
        sqlfunc.sum(case((VoucherCostAllocation.is_debit == False, VoucherCostAllocation.amount), else_=0)),
    ).first()
    total_dr = float((total_row[0] if total_row else 0) or 0)
    total_cr = float((total_row[1] if total_row else 0) or 0)

    rows = (
        q.order_by(
            VoucherHeader.voucher_date.desc(),
            VoucherCostAllocation.voucher_id.desc(),
            VoucherCostAllocation.id.asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    status_q = (
        db.query(
            VoucherLedgerLine.cost_centre_status.label("status"),
            sqlfunc.count(VoucherLedgerLine.id).label("line_count"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
    )
    status_q = _apply_voucher_scope_filters(
        status_q,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        status_q = status_q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        status_q = status_q.filter(VoucherHeader.voucher_date <= date_to)
    if ledger_name:
        status_q = status_q.filter(VoucherLedgerLine.ledger_name.ilike(f"%{ledger_name}%"))

    status_rows = status_q.group_by(VoucherLedgerLine.cost_centre_status).all()
    status_counts = {str((r.status or "")).strip(): int(r.line_count or 0) for r in status_rows}
    maintained_lines = status_counts.get("maintained", 0)
    partial_lines = status_counts.get("partial_allocation", 0)
    not_maintained_lines = status_counts.get("not_maintained", 0)
    total_status_lines = maintained_lines + partial_lines + not_maintained_lines

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "totals": {
            "dr_amount": total_dr,
            "cr_amount": total_cr,
            "net_amount": total_dr - total_cr,
        },
        "status_summary": {
            "maintained": maintained_lines,
            "partial_allocation": partial_lines,
            "not_maintained": not_maintained_lines,
            "total_status_lines": total_status_lines,
        },
        "items": [
            {
                "id": int(r.id),
                "voucher_id": int(r.voucher_id),
                "voucher_date": r.voucher_date.isoformat() if r.voucher_date else None,
                "voucher_number": r.voucher_number,
                "voucher_type": r.voucher_type,
                "ledger_name": r.ledger_name,
                "cost_centre_name": r.cost_centre_name,
                "category_name": r.category_name,
                "amount": float(r.amount or 0),
                "is_debit": bool(r.is_debit),
                "signed_amount": float(r.amount or 0) if bool(r.is_debit) else -float(r.amount or 0),
                "source_path": r.source_path,
                "source_line_index": r.source_line_index,
            }
            for r in rows
        ],
    }


@router.get("/summary")
def cost_centre_summary(
    company_id: int,
    period_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    date_from, date_to = _resolve_period_range(db, company_id, period_id, date_from, date_to)
    _validate_scope_dimensions(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    q = (
        db.query(
            VoucherCostAllocation.cost_centre_name.label("cost_centre_name"),
            sqlfunc.sum(case((VoucherCostAllocation.is_debit == True, VoucherCostAllocation.amount), else_=0)).label("dr_amount"),
            sqlfunc.sum(case((VoucherCostAllocation.is_debit == False, VoucherCostAllocation.amount), else_=0)).label("cr_amount"),
            sqlfunc.count(VoucherCostAllocation.id).label("line_count"),
            sqlfunc.count(sqlfunc.distinct(VoucherCostAllocation.voucher_id)).label("voucher_count"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherCostAllocation.voucher_id)
        .filter(VoucherCostAllocation.company_id == company_id)
    )
    q = _apply_voucher_scope_filters(
        q,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    rows = (
        q.group_by(VoucherCostAllocation.cost_centre_name)
        .order_by(VoucherCostAllocation.cost_centre_name.asc())
        .all()
    )
    return {
        "items": [
            {
                "cost_centre_name": r.cost_centre_name,
                "dr_amount": float(r.dr_amount or 0),
                "cr_amount": float(r.cr_amount or 0),
                "net_amount": float((r.dr_amount or 0) - (r.cr_amount or 0)),
                "line_count": int(r.line_count or 0),
                "voucher_count": int(r.voucher_count or 0),
            }
            for r in rows
        ]
    }


@router.get("/reconciliation")
def cost_centre_reconciliation(
    company_id: int,
    period_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    ledger_name: Optional[str] = None,
    page: int = 1,
    page_size: int = 200,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    if page < 1:
        page = 1
    if page_size < 1:
        page_size = 1
    if page_size > 1000:
        page_size = 1000

    date_from, date_to = _resolve_period_range(db, company_id, period_id, date_from, date_to)
    _validate_scope_dimensions(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    base = (
        db.query(
            VoucherLedgerLine.id.label("line_id"),
            VoucherLedgerLine.voucher_id.label("voucher_id"),
            VoucherLedgerLine.ledger_name.label("ledger_name"),
            VoucherLedgerLine.amount.label("line_amount"),
            VoucherLedgerLine.is_debit.label("is_debit"),
            VoucherLedgerLine.cost_centre_status.label("cost_centre_status"),
            VoucherLedgerLine.cost_centre_allocated_amount.label("allocated_amount"),
            VoucherLedgerLine.cost_centre_allocation_gap.label("allocation_gap"),
            VoucherHeader.voucher_date.label("voucher_date"),
            VoucherHeader.voucher_number.label("voucher_number"),
            VoucherHeader.voucher_type.label("voucher_type"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
    )
    base = _apply_voucher_scope_filters(
        base,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        base = base.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        base = base.filter(VoucherHeader.voucher_date <= date_to)
    if ledger_name:
        base = base.filter(VoucherLedgerLine.ledger_name.ilike(f"%{ledger_name}%"))

    total_lines = int(base.count() or 0)

    status_rows = (
        base.with_entities(
            VoucherLedgerLine.cost_centre_status.label("status"),
            sqlfunc.count(VoucherLedgerLine.id).label("line_count"),
        )
        .group_by(VoucherLedgerLine.cost_centre_status)
        .all()
    )
    status_counts = {str((r.status or "")).strip(): int(r.line_count or 0) for r in status_rows}
    maintained_lines = status_counts.get("maintained", 0)
    partial_lines = status_counts.get("partial_allocation", 0)
    not_maintained_lines = status_counts.get("not_maintained", 0)
    classified_lines = maintained_lines + partial_lines + not_maintained_lines
    completeness_score = (maintained_lines / classified_lines * 100.0) if classified_lines > 0 else 0.0

    unmatched_rows_q = (
        db.query(
            VoucherCostAllocation.id,
            VoucherCostAllocation.cost_centre_name,
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherCostAllocation.voucher_id)
        .outerjoin(
            CostCentreMaster,
            (CostCentreMaster.company_id == VoucherCostAllocation.company_id)
            & (sqlfunc.lower(sqlfunc.trim(CostCentreMaster.name)) == sqlfunc.lower(sqlfunc.trim(VoucherCostAllocation.cost_centre_name))),
        )
        .filter(
            VoucherCostAllocation.company_id == company_id,
            CostCentreMaster.id.is_(None),
        )
    )
    unmatched_rows_q = _apply_voucher_scope_filters(
        unmatched_rows_q,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        unmatched_rows_q = unmatched_rows_q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        unmatched_rows_q = unmatched_rows_q.filter(VoucherHeader.voucher_date <= date_to)
    unmatched_cost_centre_names = sorted({
        str(r.cost_centre_name or "").strip()
        for r in unmatched_rows_q.all()
        if str(r.cost_centre_name or "").strip()
    })

    rows = (
        base.order_by(VoucherHeader.voucher_date.desc(), VoucherLedgerLine.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    items = []
    for r in rows:
        line_amount = float(r.line_amount or 0)
        allocated_amount = float(r.allocated_amount or 0)
        gap = float(r.allocation_gap if r.allocation_gap is not None else (line_amount - allocated_amount))
        issues = []
        if (r.cost_centre_status or "") == "not_maintained":
            issues.append("missing_allocation")
        if (r.cost_centre_status or "") == "partial_allocation":
            issues.append("partial_allocation")
        if abs(gap) > 1:
            issues.append("allocation_sum_mismatch")
        items.append({
            "line_id": int(r.line_id),
            "voucher_id": int(r.voucher_id),
            "voucher_date": r.voucher_date.isoformat() if r.voucher_date else None,
            "voucher_number": r.voucher_number,
            "voucher_type": r.voucher_type,
            "ledger_name": r.ledger_name,
            "is_debit": bool(r.is_debit),
            "line_amount": line_amount,
            "allocated_amount": allocated_amount,
            "allocation_gap": gap,
            "cost_centre_status": r.cost_centre_status or "unknown",
            "issues": issues,
        })

    return {
        "period": {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
        },
        "summary": {
            "total_ledger_lines": total_lines,
            "maintained_lines": maintained_lines,
            "partial_lines": partial_lines,
            "not_maintained_lines": not_maintained_lines,
            "classified_lines": classified_lines,
            "completeness_score": round(completeness_score, 2),
            "missing_or_partial_lines": partial_lines + not_maintained_lines,
            "unmatched_cost_centre_names_count": len(unmatched_cost_centre_names),
        },
        "unmatched_cost_centre_names": unmatched_cost_centre_names,
        "page": page,
        "page_size": page_size,
        "items": items,
    }


@router.get("/completeness")
def cost_centre_completeness(
    company_id: int,
    period_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    branch_id: Optional[int] = None,
    entity_gstin_id: Optional[int] = None,
    entity_book_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer")),
):
    date_from, date_to = _resolve_period_range(db, company_id, period_id, date_from, date_to)
    _validate_scope_dimensions(
        db,
        company_id=company_id,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )

    q = (
        db.query(
            VoucherLedgerLine.cost_centre_status.label("status"),
            sqlfunc.count(VoucherLedgerLine.id).label("line_count"),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherLedgerLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
    )
    q = _apply_voucher_scope_filters(
        q,
        branch_id=branch_id,
        entity_gstin_id=entity_gstin_id,
        entity_book_id=entity_book_id,
    )
    if date_from:
        q = q.filter(VoucherHeader.voucher_date >= date_from)
    if date_to:
        q = q.filter(VoucherHeader.voucher_date <= date_to)

    rows = q.group_by(VoucherLedgerLine.cost_centre_status).all()
    status_counts = {str((r.status or "")).strip(): int(r.line_count or 0) for r in rows}
    maintained_lines = status_counts.get("maintained", 0)
    partial_lines = status_counts.get("partial_allocation", 0)
    not_maintained_lines = status_counts.get("not_maintained", 0)
    classified_lines = maintained_lines + partial_lines + not_maintained_lines
    completeness_score = (maintained_lines / classified_lines * 100.0) if classified_lines > 0 else 0.0

    return {
        "period": {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
        },
        "metrics": {
            "maintained_lines": maintained_lines,
            "partial_lines": partial_lines,
            "not_maintained_lines": not_maintained_lines,
            "classified_lines": classified_lines,
            "completeness_score": round(completeness_score, 2),
        },
    }
