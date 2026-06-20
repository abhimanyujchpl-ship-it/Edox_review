"""Global Search API - Search across ledgers, vouchers, notes, documents."""

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import String, cast, func, or_
from sqlalchemy.orm import Session

from app.core.company_scope import get_company_scope_ids
from app.core.database import get_db
from app.core.security import get_current_user

router = APIRouter(prefix="/api/search", tags=["Search"])


@router.get("/global")
def global_search(
    q: str = Query(..., min_length=2),
    company_id: int = Query(...),
    entity_types: Optional[str] = None,
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Global search across all entity types."""
    from app.models.adjustment import AdjustmentEntry
    from app.models.document import Document
    from app.models.financial import FinancialNote
    from app.models.masters import LedgerMaster
    from app.models.voucher import VoucherHeader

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
        for ledger in ledgers:
            results.append(
                {
                    "type": "ledger",
                    "id": ledger.id,
                    "title": ledger.name,
                    "subtitle": f"Group: {ledger.parent or ''} | Balance: INR {float(ledger.closing_balance or 0):,.2f}",
                    "meta": {
                        "group": ledger.parent,
                        "primary_group": ledger.primary_group,
                        "balance": float(ledger.closing_balance or 0),
                    },
                }
            )

    if "voucher" in types:
        vouchers = (
            db.query(VoucherHeader)
            .filter(
                VoucherHeader.company_id.in_(company_ids),
                or_(
                    VoucherHeader.party_name.ilike(term),
                    VoucherHeader.narration.ilike(term),
                    VoucherHeader.voucher_number.ilike(term),
                    VoucherHeader.voucher_type.ilike(term),
                ),
            )
            .order_by(VoucherHeader.voucher_date.desc())
            .limit(limit)
            .all()
        )
        for voucher in vouchers:
            results.append(
                {
                    "type": "voucher",
                    "id": voucher.id,
                    "title": f"{voucher.voucher_type} #{voucher.voucher_number}",
                    "subtitle": f"{voucher.party_name or ''} | INR {float(voucher.amount or 0):,.2f} | {voucher.voucher_date}",
                    "meta": {
                        "voucher_type": voucher.voucher_type,
                        "date": str(voucher.voucher_date),
                        "amount": float(voucher.amount or 0),
                    },
                }
            )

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
        for note in notes:
            results.append(
                {
                    "type": "note",
                    "id": note.id,
                    "title": f"Note {note.note_ref}: {note.title}",
                    "subtitle": f"INR {float(note.amount or 0):,.2f}",
                    "meta": {"note_ref": note.note_ref, "amount": float(note.amount or 0)},
                }
            )

    if "document" in types:
        docs = (
            db.query(Document)
            .filter(
                Document.company_id.in_(company_ids),
                Document.is_active == True,  # noqa: E712
                or_(
                    Document.title.ilike(term),
                    Document.description.ilike(term),
                    Document.file_name.ilike(term),
                ),
            )
            .limit(limit)
            .all()
        )
        for doc in docs:
            results.append(
                {
                    "type": "document",
                    "id": doc.id,
                    "title": doc.title,
                    "subtitle": f"{doc.file_type or ''} | {doc.category or 'general'} | {doc.entity_type}",
                    "meta": {"file_type": doc.file_type, "category": doc.category},
                }
            )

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
        for adjustment in adjustments:
            results.append(
                {
                    "type": "adjustment",
                    "id": adjustment.id,
                    "title": f"Adjustment {adjustment.entry_number}",
                    "subtitle": f"{adjustment.status} | INR {float(adjustment.total_amount or 0):,.2f} | {adjustment.entry_date}",
                    "meta": {"status": adjustment.status, "amount": float(adjustment.total_amount or 0)},
                }
            )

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
    return [row.name for row in ledgers]
