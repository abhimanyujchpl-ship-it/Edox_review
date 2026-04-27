"""Global Search API — Search across ledgers, vouchers, notes, documents."""

from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_, func, cast, String

from app.core.database import get_db
from app.core.security import get_current_user
from app.core.company_scope import get_company_scope_ids

router = APIRouter(prefix="/api/search", tags=["Search"])


@router.get("/global")
def global_search(
    q: str = Query(..., min_length=2),
    company_id: int = Query(...),
    entity_types: Optional[str] = None,  # comma-separated: ledger,voucher,note,document,adjustment
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Global search across all entity types."""
    from app.models.masters import LedgerMaster, VoucherMaster
    from app.models.financial import FinancialNote
    from app.models.document import Document
    from app.models.adjustment import AdjustmentEntry

    term = f"%{q}%"
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    types = entity_types.split(",") if entity_types else ["ledger", "voucher", "note", "document", "adjustment"]
    results = []

    if "ledger" in types:
        ledgers = (
            db.query(LedgerMaster)
            .filter(
                LedgerMaster.company_id.in_(company_ids),
                or_(
                    LedgerMaster.name.ilike(term),
                    LedgerMaster.parent.ilike(term),
                    LedgerMaster.primary_group.ilike(term),
                ),
            )
            .limit(limit)
            .all()
        )
        for l in ledgers:
            results.append({
                "type": "ledger",
                "id": l.id,
                "title": l.name,
                "subtitle": f"Group: {l.parent or ''} | Balance: ₹{float(l.closing_balance or 0):,.2f}",
                "meta": {"group": l.parent, "primary_group": l.primary_group, "balance": float(l.closing_balance or 0)},
            })

    if "voucher" in types:
        vouchers = (
            db.query(VoucherMaster)
            .filter(
                VoucherMaster.company_id.in_(company_ids),
                or_(
                    VoucherMaster.party_name.ilike(term),
                    VoucherMaster.narration.ilike(term),
                    VoucherMaster.voucher_number.ilike(term),
                    VoucherMaster.voucher_type_name.ilike(term),
                ),
            )
            .order_by(VoucherMaster.date.desc())
            .limit(limit)
            .all()
        )
        for v in vouchers:
            results.append({
                "type": "voucher",
                "id": v.id,
                "title": f"{v.voucher_type_name} #{v.voucher_number}",
                "subtitle": f"{v.party_name or ''} | ₹{float(v.amount or 0):,.2f} | {v.date}",
                "meta": {"voucher_type": v.voucher_type_name, "date": str(v.date), "amount": float(v.amount or 0)},
            })

    if "note" in types:
        notes = (
            db.query(FinancialNote)
            .filter(
                FinancialNote.period_id.isnot(None),
                or_(
                    FinancialNote.note_ref.ilike(term),
                    FinancialNote.title.ilike(term),
                ),
            )
            .limit(limit)
            .all()
        )
        for n in notes:
            results.append({
                "type": "note",
                "id": n.id,
                "title": f"Note {n.note_ref}: {n.title}",
                "subtitle": f"₹{float(n.amount or 0):,.2f}",
                "meta": {"note_ref": n.note_ref, "amount": float(n.amount or 0)},
            })

    if "document" in types:
        docs = (
            db.query(Document)
            .filter(
                Document.company_id.in_(company_ids),
                Document.is_active == True,
                or_(
                    Document.title.ilike(term),
                    Document.description.ilike(term),
                    Document.file_name.ilike(term),
                ),
            )
            .limit(limit)
            .all()
        )
        for d in docs:
            results.append({
                "type": "document",
                "id": d.id,
                "title": d.title,
                "subtitle": f"{d.file_type or ''} | {d.category or 'general'} | {d.entity_type}",
                "meta": {"file_type": d.file_type, "category": d.category},
            })

    if "adjustment" in types:
        adjustments = (
            db.query(AdjustmentEntry)
            .filter(
                AdjustmentEntry.company_id.in_(company_ids),
                or_(
                    AdjustmentEntry.entry_number.ilike(term),
                    AdjustmentEntry.narration.ilike(term),
                ),
            )
            .limit(limit)
            .all()
        )
        for a in adjustments:
            results.append({
                "type": "adjustment",
                "id": a.id,
                "title": f"Adjustment {a.entry_number}",
                "subtitle": f"{a.status} | ₹{float(a.total_amount or 0):,.2f} | {a.entry_date}",
                "meta": {"status": a.status, "amount": float(a.total_amount or 0)},
            })

    return {
        "query": q,
        "total_results": len(results),
        "results": results[:limit],
    }


@router.get("/suggestions")
def search_suggestions(
    q: str = Query(..., min_length=1),
    company_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Quick suggestions for search autocomplete."""
    from app.models.masters import LedgerMaster

    term = f"%{q}%"
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    ledgers = (
        db.query(LedgerMaster.name)
        .filter(LedgerMaster.company_id.in_(company_ids), LedgerMaster.name.ilike(term))
        .limit(10)
        .all()
    )
    return [l.name for l in ledgers]
