"""Disclosure Checklist API — Ind AS / AS / Companies Act compliance tracking."""

from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.disclosure import DisclosureChecklist, DisclosureItem
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)

router = APIRouter(prefix="/api/disclosures", tags=["Disclosures"])


# ── Ind AS Disclosure Templates ───────────────────────────────────────────────

IND_AS_DISCLOSURE_ITEMS = [
    # Ind AS 1 - Presentation of Financial Statements
    {"section": "Ind AS 1", "reference": "Para 10", "requirement": "Complete set of financial statements presented", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 16", "requirement": "Explicit statement of compliance with Ind AS", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 25", "requirement": "Going concern assessment disclosed", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 38", "requirement": "Comparative information for prior periods", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 51", "requirement": "Name of entity and changes since previous period", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 112", "requirement": "Significant accounting policies disclosed", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 122", "requirement": "Key judgements in applying accounting policies", "is_mandatory": True},
    {"section": "Ind AS 1", "reference": "Para 125", "requirement": "Key estimation uncertainties disclosed", "is_mandatory": True},
    # Ind AS 2 - Inventories
    {"section": "Ind AS 2", "reference": "Para 36", "requirement": "Accounting policies for inventories including cost formula", "is_mandatory": True},
    {"section": "Ind AS 2", "reference": "Para 36(b)", "requirement": "Total carrying amount of inventories by classification", "is_mandatory": True},
    {"section": "Ind AS 2", "reference": "Para 36(d)", "requirement": "Carrying amount carried at fair value less costs to sell", "is_mandatory": True},
    {"section": "Ind AS 2", "reference": "Para 36(e)", "requirement": "Amount of inventories recognised as expense", "is_mandatory": True},
    {"section": "Ind AS 2", "reference": "Para 36(f)", "requirement": "Write-downs of inventory recognised", "is_mandatory": True},
    # Ind AS 7 - Cash Flow
    {"section": "Ind AS 7", "reference": "Para 18", "requirement": "Cash flows from operating activities disclosed", "is_mandatory": True},
    {"section": "Ind AS 7", "reference": "Para 21", "requirement": "Cash flows from investing activities disclosed", "is_mandatory": True},
    {"section": "Ind AS 7", "reference": "Para 27", "requirement": "Cash flows from financing activities disclosed", "is_mandatory": True},
    # Ind AS 8 - Accounting Policies
    {"section": "Ind AS 8", "reference": "Para 28", "requirement": "Changes in accounting policies disclosed with impact", "is_mandatory": True},
    {"section": "Ind AS 8", "reference": "Para 39", "requirement": "Prior period errors disclosed with restatement", "is_mandatory": True},
    # Ind AS 16 - PPE
    {"section": "Ind AS 16", "reference": "Para 73", "requirement": "Measurement bases for PPE", "is_mandatory": True},
    {"section": "Ind AS 16", "reference": "Para 73(d)", "requirement": "Depreciation methods and useful lives", "is_mandatory": True},
    {"section": "Ind AS 16", "reference": "Para 73(e)", "requirement": "Gross carrying amount and accumulated depreciation", "is_mandatory": True},
    # Ind AS 19 - Employee Benefits
    {"section": "Ind AS 19", "reference": "Para 135", "requirement": "Post-employment benefit obligations disclosed", "is_mandatory": True},
    {"section": "Ind AS 19", "reference": "Para 140", "requirement": "Defined benefit plan characteristics and risks", "is_mandatory": True},
    # Ind AS 24 - Related Party
    {"section": "Ind AS 24", "reference": "Para 13", "requirement": "Related party relationships disclosed", "is_mandatory": True},
    {"section": "Ind AS 24", "reference": "Para 18", "requirement": "Key management compensation disclosed", "is_mandatory": True},
    # Ind AS 33 - EPS
    {"section": "Ind AS 33", "reference": "Para 66", "requirement": "Basic and diluted EPS on face of P&L", "is_mandatory": True},
    {"section": "Ind AS 33", "reference": "Para 70", "requirement": "Amounts used as numerators for EPS", "is_mandatory": True},
    # Ind AS 36 - Impairment
    {"section": "Ind AS 36", "reference": "Para 126", "requirement": "Impairment losses recognised/reversed disclosed", "is_mandatory": True},
    # Ind AS 37 - Provisions
    {"section": "Ind AS 37", "reference": "Para 84", "requirement": "Carrying amount reconciliation for provisions", "is_mandatory": True},
    {"section": "Ind AS 37", "reference": "Para 86", "requirement": "Nature and expected timing of outflows", "is_mandatory": True},
    # Companies Act 2013
    {"section": "Companies Act", "reference": "Schedule III", "requirement": "Balance Sheet as per Schedule III format", "is_mandatory": True},
    {"section": "Companies Act", "reference": "Schedule III", "requirement": "Statement of Profit and Loss as per Schedule III", "is_mandatory": True},
    {"section": "Companies Act", "reference": "Section 129", "requirement": "Financial statements give true and fair view", "is_mandatory": True},
    {"section": "Companies Act", "reference": "Section 134", "requirement": "Board report attached with financials", "is_mandatory": False},
    {"section": "Companies Act", "reference": "CARO 2020", "requirement": "CARO 2020 reporting requirements addressed", "is_mandatory": False},
]


# ── Schemas ───────────────────────────────────────────────────────────────────

class ChecklistCreateRequest(BaseModel):
    company_id: int
    financial_basis: str = DEFAULT_FINANCIAL_BASIS
    period_id: Optional[int] = None
    name: str
    checklist_type: str = "ind_as"
    description: Optional[str] = None

class ItemUpdateRequest(BaseModel):
    status: Optional[str] = None  # pending / completed / reviewed / not_applicable
    compliance_note: Optional[str] = None


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.get("/checklists")
def list_checklists(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List disclosure checklists."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    q = db.query(DisclosureChecklist).filter(
        DisclosureChecklist.company_id == company_id,
        DisclosureChecklist.financial_basis == basis_key,
    )
    if period_id:
        q = q.filter(DisclosureChecklist.period_id == period_id)
    checklists = q.order_by(DisclosureChecklist.created_at.desc()).all()
    return [
        {
            "id": c.id,
            "name": c.name,
            "financial_basis": c.financial_basis,
            "checklist_type": c.checklist_type,
            "description": c.description,
            "total_items": c.total_items,
            "completed_items": c.completed_items,
            "reviewed_items": c.reviewed_items,
            "status": c.status,
            "progress_pct": round((c.completed_items or 0) / max(c.total_items or 1, 1) * 100, 1),
        }
        for c in checklists
    ]


@router.post("/checklists")
def create_checklist(
    req: ChecklistCreateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Create checklist and seed with standard items."""
    try:
        basis_key = normalize_financial_basis(req.financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    checklist = DisclosureChecklist(
        company_id=req.company_id,
        financial_basis=basis_key,
        period_id=req.period_id,
        name=req.name,
        checklist_type=req.checklist_type,
        description=req.description,
        created_by=current_user.username if current_user else None,
    )
    db.add(checklist)
    db.flush()

    # Seed items from template
    items = IND_AS_DISCLOSURE_ITEMS if req.checklist_type == "ind_as" else IND_AS_DISCLOSURE_ITEMS
    for i, item_data in enumerate(items):
        item = DisclosureItem(
            checklist_id=checklist.id,
            section=item_data["section"],
            reference=item_data["reference"],
            requirement=item_data["requirement"],
            is_mandatory=item_data.get("is_mandatory", True),
            display_order=i + 1,
        )
        db.add(item)

    checklist.total_items = len(items)
    db.commit()
    db.refresh(checklist)

    return {
        "id": checklist.id,
        "name": checklist.name,
        "financial_basis": checklist.financial_basis,
        "total_items": checklist.total_items,
    }


@router.get("/checklists/{checklist_id}")
def get_checklist(
    checklist_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get checklist with all items."""
    c = db.query(DisclosureChecklist).filter(DisclosureChecklist.id == checklist_id).first()
    if not c:
        raise HTTPException(404, "Checklist not found")

    items = (
        db.query(DisclosureItem)
        .filter(DisclosureItem.checklist_id == checklist_id)
        .order_by(DisclosureItem.display_order)
        .all()
    )

    sections = {}
    for item in items:
        sec = item.section or "General"
        if sec not in sections:
            sections[sec] = []
        sections[sec].append({
            "id": item.id,
            "reference": item.reference,
            "requirement": item.requirement,
            "guidance": item.guidance,
            "status": item.status,
            "compliance_note": item.compliance_note,
            "is_mandatory": item.is_mandatory,
            "completed_by": item.completed_by,
            "reviewed_by": item.reviewed_by,
        })

    return {
        "id": c.id,
        "name": c.name,
        "financial_basis": c.financial_basis,
        "checklist_type": c.checklist_type,
        "description": c.description,
        "total_items": c.total_items,
        "completed_items": c.completed_items,
        "reviewed_items": c.reviewed_items,
        "status": c.status,
        "sections": sections,
    }


@router.put("/items/{item_id}")
def update_item(
    item_id: int,
    req: ItemUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Update a disclosure item status."""
    item = db.query(DisclosureItem).filter(DisclosureItem.id == item_id).first()
    if not item:
        raise HTTPException(404, "Item not found")

    if req.status is not None:
        item.status = req.status
        if req.status == "completed":
            item.completed_by = current_user.username if current_user else None
            from datetime import datetime, timezone
            item.completed_at = datetime.now(timezone.utc)
        elif req.status == "reviewed":
            item.reviewed_by = current_user.username if current_user else None
            from datetime import datetime, timezone
            item.reviewed_at = datetime.now(timezone.utc)

    if req.compliance_note is not None:
        item.compliance_note = req.compliance_note

    # Recalculate parent checklist counts
    checklist = db.query(DisclosureChecklist).filter(DisclosureChecklist.id == item.checklist_id).first()
    if checklist:
        all_items = db.query(DisclosureItem).filter(DisclosureItem.checklist_id == checklist.id).all()
        checklist.completed_items = sum(1 for i in all_items if i.status in ("completed", "reviewed", "not_applicable"))
        checklist.reviewed_items = sum(1 for i in all_items if i.status == "reviewed")
        if checklist.completed_items >= checklist.total_items:
            checklist.status = "completed"
        elif checklist.completed_items > 0:
            checklist.status = "in_progress"
        else:
            checklist.status = "pending"

    db.commit()
    return {"detail": "Updated", "status": item.status}


@router.put("/items/{item_id}/bulk-update")
def bulk_update_items(
    item_ids: List[int],
    status: str = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Bulk update item statuses."""
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc)
    username = current_user.username if current_user else None

    items = db.query(DisclosureItem).filter(DisclosureItem.id.in_(item_ids)).all()
    for item in items:
        item.status = status
        if status == "completed":
            item.completed_by = username
            item.completed_at = now
        elif status == "reviewed":
            item.reviewed_by = username
            item.reviewed_at = now

    # Recalculate parent checklists
    checklist_ids = set(item.checklist_id for item in items)
    for cid in checklist_ids:
        checklist = db.query(DisclosureChecklist).filter(DisclosureChecklist.id == cid).first()
        if checklist:
            all_items = db.query(DisclosureItem).filter(DisclosureItem.checklist_id == cid).all()
            checklist.completed_items = sum(1 for i in all_items if i.status in ("completed", "reviewed", "not_applicable"))
            checklist.reviewed_items = sum(1 for i in all_items if i.status == "reviewed")

    db.commit()
    return {"detail": f"Updated {len(items)} items"}


@router.delete("/checklists/{checklist_id}")
def delete_checklist(
    checklist_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Delete a checklist and all its items."""
    c = db.query(DisclosureChecklist).filter(DisclosureChecklist.id == checklist_id).first()
    if not c:
        raise HTTPException(404, "Checklist not found")
    db.delete(c)
    db.commit()
    return {"detail": "Deleted"}


@router.get("/summary")
def disclosure_summary(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get overall disclosure compliance summary."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    q = db.query(DisclosureChecklist).filter(
        DisclosureChecklist.company_id == company_id,
        DisclosureChecklist.financial_basis == basis_key,
    )
    if period_id:
        q = q.filter(DisclosureChecklist.period_id == period_id)
    checklists = q.all()

    total = sum(c.total_items or 0 for c in checklists)
    completed = sum(c.completed_items or 0 for c in checklists)
    reviewed = sum(c.reviewed_items or 0 for c in checklists)

    return {
        "checklist_count": len(checklists),
        "total_items": total,
        "completed_items": completed,
        "reviewed_items": reviewed,
        "pending_items": total - completed,
        "overall_progress": round(completed / max(total, 1) * 100, 1),
    }
