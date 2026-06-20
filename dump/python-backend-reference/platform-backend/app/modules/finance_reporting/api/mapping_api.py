"""Mapping Engine API — Dynamic ledger→statement mapping templates and rules."""

from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.mapping import MappingTemplate, MappingRule

router = APIRouter(prefix="/api/mapping", tags=["Mapping Engine"])


# ── Schemas ───────────────────────────────────────────────────────────────────

class RuleIn(BaseModel):
    source_type: str  # ledger_name / group_name / primary_group / pattern
    source_value: str
    source_pattern: Optional[str] = None
    target_statement: str  # balance_sheet / profit_loss / cash_flow
    target_note_ref: str
    target_label: Optional[str] = None
    split_percentage: Optional[int] = None
    split_target_note_ref: Optional[str] = None
    sign: int = 1
    priority: int = 100
    notes: Optional[str] = None

class TemplateCreateRequest(BaseModel):
    company_id: Optional[int] = None
    name: str
    description: Optional[str] = None
    standard: str = "ind_as"
    industry: Optional[str] = None
    rules: Optional[List[RuleIn]] = None

class TemplateUpdateRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    standard: Optional[str] = None
    is_active: Optional[bool] = None

class RuleUpdateRequest(BaseModel):
    source_type: Optional[str] = None
    source_value: Optional[str] = None
    source_pattern: Optional[str] = None
    target_statement: Optional[str] = None
    target_note_ref: Optional[str] = None
    target_label: Optional[str] = None
    split_percentage: Optional[int] = None
    split_target_note_ref: Optional[str] = None
    sign: Optional[int] = None
    priority: Optional[int] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None


# ── Template Endpoints ────────────────────────────────────────────────────────

@router.get("/templates")
def list_templates(
    company_id: Optional[int] = None,
    standard: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List mapping templates (system + company-specific)."""
    q = db.query(MappingTemplate).filter(MappingTemplate.is_active == True)
    if company_id is not None:
        # Include system templates + company-specific ones
        q = q.filter(
            (MappingTemplate.company_id == company_id) | (MappingTemplate.is_system == True)
        )
    if standard:
        q = q.filter(MappingTemplate.standard == standard)
    templates = q.order_by(MappingTemplate.is_system.desc(), MappingTemplate.name).all()

    result = []
    for t in templates:
        rule_count = db.query(func.count(MappingRule.id)).filter(MappingRule.template_id == t.id).scalar()
        result.append({
            "id": t.id,
            "company_id": t.company_id,
            "name": t.name,
            "description": t.description,
            "standard": t.standard,
            "is_system": t.is_system,
            "is_active": t.is_active,
            "industry": t.industry,
            "rule_count": rule_count or 0,
            "created_by": t.created_by,
        })
    return result


@router.post("/templates")
def create_template(
    req: TemplateCreateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Create a new mapping template with optional initial rules."""
    template = MappingTemplate(
        company_id=req.company_id,
        name=req.name,
        description=req.description,
        standard=req.standard,
        industry=req.industry,
        is_system=False,
        created_by=current_user.username if current_user else None,
    )
    db.add(template)
    db.flush()

    if req.rules:
        for rule_data in req.rules:
            rule = MappingRule(
                template_id=template.id,
                source_type=rule_data.source_type,
                source_value=rule_data.source_value,
                source_pattern=rule_data.source_pattern,
                target_statement=rule_data.target_statement,
                target_note_ref=rule_data.target_note_ref,
                target_label=rule_data.target_label,
                split_percentage=rule_data.split_percentage,
                split_target_note_ref=rule_data.split_target_note_ref,
                sign=rule_data.sign,
                priority=rule_data.priority,
                notes=rule_data.notes,
            )
            db.add(rule)

    db.commit()
    db.refresh(template)
    return {"id": template.id, "name": template.name}


@router.get("/templates/{template_id}")
def get_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get template with all rules."""
    t = db.query(MappingTemplate).filter(MappingTemplate.id == template_id).first()
    if not t:
        raise HTTPException(404, "Template not found")

    rules = (
        db.query(MappingRule)
        .filter(MappingRule.template_id == template_id)
        .order_by(MappingRule.priority, MappingRule.source_value)
        .all()
    )

    return {
        "id": t.id,
        "company_id": t.company_id,
        "name": t.name,
        "description": t.description,
        "standard": t.standard,
        "is_system": t.is_system,
        "is_active": t.is_active,
        "industry": t.industry,
        "created_by": t.created_by,
        "rules": [
            {
                "id": r.id,
                "source_type": r.source_type,
                "source_value": r.source_value,
                "source_pattern": r.source_pattern,
                "target_statement": r.target_statement,
                "target_note_ref": r.target_note_ref,
                "target_label": r.target_label,
                "split_percentage": r.split_percentage,
                "split_target_note_ref": r.split_target_note_ref,
                "sign": r.sign,
                "priority": r.priority,
                "is_active": r.is_active,
                "notes": r.notes,
            }
            for r in rules
        ],
    }


@router.put("/templates/{template_id}")
def update_template(
    template_id: int,
    req: TemplateUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Update template metadata."""
    t = db.query(MappingTemplate).filter(MappingTemplate.id == template_id).first()
    if not t:
        raise HTTPException(404, "Template not found")
    if t.is_system:
        raise HTTPException(400, "System templates cannot be modified")

    if req.name is not None:
        t.name = req.name
    if req.description is not None:
        t.description = req.description
    if req.standard is not None:
        t.standard = req.standard
    if req.is_active is not None:
        t.is_active = req.is_active
    db.commit()
    return {"detail": "Updated"}


@router.delete("/templates/{template_id}")
def delete_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Delete a user-created template."""
    t = db.query(MappingTemplate).filter(MappingTemplate.id == template_id).first()
    if not t:
        raise HTTPException(404, "Template not found")
    if t.is_system:
        raise HTTPException(400, "System templates cannot be deleted")
    db.delete(t)
    db.commit()
    return {"detail": "Deleted"}


@router.post("/templates/{template_id}/clone")
def clone_template(
    template_id: int,
    company_id: int = Query(...),
    name: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Clone a template (including rules) for customization."""
    src = db.query(MappingTemplate).filter(MappingTemplate.id == template_id).first()
    if not src:
        raise HTTPException(404, "Template not found")

    clone = MappingTemplate(
        company_id=company_id,
        name=name or f"{src.name} (Copy)",
        description=src.description,
        standard=src.standard,
        is_system=False,
        industry=src.industry,
        created_by=current_user.username if current_user else None,
    )
    db.add(clone)
    db.flush()

    rules = db.query(MappingRule).filter(MappingRule.template_id == template_id).all()
    for r in rules:
        db.add(MappingRule(
            template_id=clone.id,
            source_type=r.source_type,
            source_value=r.source_value,
            source_pattern=r.source_pattern,
            target_statement=r.target_statement,
            target_note_ref=r.target_note_ref,
            target_label=r.target_label,
            split_percentage=r.split_percentage,
            split_target_note_ref=r.split_target_note_ref,
            sign=r.sign,
            priority=r.priority,
            notes=r.notes,
        ))
    db.commit()
    return {"id": clone.id, "name": clone.name}


# ── Rule Endpoints ────────────────────────────────────────────────────────────

@router.post("/templates/{template_id}/rules")
def add_rule(
    template_id: int,
    req: RuleIn,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Add a mapping rule to a template."""
    t = db.query(MappingTemplate).filter(MappingTemplate.id == template_id).first()
    if not t:
        raise HTTPException(404, "Template not found")
    if t.is_system:
        raise HTTPException(400, "Cannot modify system template rules")

    rule = MappingRule(
        template_id=template_id,
        source_type=req.source_type,
        source_value=req.source_value,
        source_pattern=req.source_pattern,
        target_statement=req.target_statement,
        target_note_ref=req.target_note_ref,
        target_label=req.target_label,
        split_percentage=req.split_percentage,
        split_target_note_ref=req.split_target_note_ref,
        sign=req.sign,
        priority=req.priority,
        notes=req.notes,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return {"id": rule.id}


@router.put("/rules/{rule_id}")
def update_rule(
    rule_id: int,
    req: RuleUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Update an existing mapping rule."""
    r = db.query(MappingRule).filter(MappingRule.id == rule_id).first()
    if not r:
        raise HTTPException(404, "Rule not found")
    for field, value in req.model_dump(exclude_unset=True).items():
        setattr(r, field, value)
    db.commit()
    return {"detail": "Updated"}


@router.delete("/rules/{rule_id}")
def delete_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Delete a mapping rule."""
    r = db.query(MappingRule).filter(MappingRule.id == rule_id).first()
    if not r:
        raise HTTPException(404, "Rule not found")
    db.delete(r)
    db.commit()
    return {"detail": "Deleted"}


# ── Preview / Apply ───────────────────────────────────────────────────────────

@router.get("/preview")
def preview_mapping(
    template_id: int = Query(...),
    company_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Preview how ledgers map given a template (without saving)."""
    import re
    from app.models.masters import LedgerMaster

    rules = (
        db.query(MappingRule)
        .filter(MappingRule.template_id == template_id, MappingRule.is_active == True)
        .order_by(MappingRule.priority)
        .all()
    )

    ledgers = (
        db.query(LedgerMaster)
        .filter(LedgerMaster.company_id == company_id)
        .all()
    )

    mapped = []
    unmapped = []

    for led in ledgers:
        found = False
        for rule in rules:
            match = False
            if rule.source_type == "ledger_name" and rule.source_value.lower() == (led.name or "").lower():
                match = True
            elif rule.source_type == "group_name" and rule.source_value.lower() == (led.parent or "").lower():
                match = True
            elif rule.source_type == "primary_group" and rule.source_value.lower() == (led.primary_group or "").lower():
                match = True
            elif rule.source_type == "pattern" and rule.source_pattern:
                if re.search(rule.source_pattern, led.name or "", re.IGNORECASE):
                    match = True

            if match:
                mapped.append({
                    "ledger_name": led.name,
                    "group": led.parent,
                    "primary_group": led.primary_group,
                    "closing_balance": float(led.closing_balance or 0),
                    "target_statement": rule.target_statement,
                    "target_note_ref": rule.target_note_ref,
                    "target_label": rule.target_label,
                    "rule_source": rule.source_type,
                    "rule_value": rule.source_value,
                })
                found = True
                break
        if not found:
            unmapped.append({
                "ledger_name": led.name,
                "group": led.parent,
                "primary_group": led.primary_group,
                "closing_balance": float(led.closing_balance or 0),
            })

    return {
        "total_ledgers": len(ledgers),
        "mapped_count": len(mapped),
        "unmapped_count": len(unmapped),
        "coverage_pct": round(len(mapped) / max(len(ledgers), 1) * 100, 1),
        "mapped": mapped,
        "unmapped": unmapped,
    }


# ── Seed Defaults ──────────────────────────────────────────────────────────

_IND_AS_DEFAULT_RULES = [
    ("primary_group", "Current Assets", "balance_sheet", "Note 8", "Trade Receivables", 1, 10),
    ("primary_group", "Current Liabilities", "balance_sheet", "Note 11", "Trade Payables", 1, 10),
    ("primary_group", "Fixed Assets", "balance_sheet", "Note 1", "Property, Plant & Equipment", 1, 10),
    ("primary_group", "Investments", "balance_sheet", "Note 5", "Investments", 1, 10),
    ("primary_group", "Loans (Liability)", "balance_sheet", "Note 14", "Borrowings", 1, 10),
    ("primary_group", "Capital Account", "balance_sheet", "Note 13", "Share Capital", 1, 10),
    ("primary_group", "Reserves & Surplus", "balance_sheet", "Note 13A", "Reserves & Surplus", 1, 10),
    ("primary_group", "Direct Incomes", "profit_loss", "Note 17", "Revenue from Operations", 1, 10),
    ("primary_group", "Indirect Incomes", "profit_loss", "Note 18", "Other Income", 1, 10),
    ("primary_group", "Direct Expenses", "profit_loss", "Note 19", "Cost of Materials Consumed", 1, 10),
    ("primary_group", "Indirect Expenses", "profit_loss", "Note 20", "Other Expenses", 1, 10),
    ("primary_group", "Purchase Accounts", "profit_loss", "Note 19A", "Purchases", 1, 10),
    ("primary_group", "Sales Accounts", "profit_loss", "Note 17A", "Sales", 1, 10),
    ("group_name", "Sundry Debtors", "balance_sheet", "Note 8", "Trade Receivables", 1, 20),
    ("group_name", "Sundry Creditors", "balance_sheet", "Note 11", "Trade Payables", 1, 20),
    ("group_name", "Bank Accounts", "balance_sheet", "Note 10", "Cash & Bank Balances", 1, 20),
    ("group_name", "Cash-in-Hand", "balance_sheet", "Note 10", "Cash & Bank Balances", 1, 20),
    ("group_name", "Duties & Taxes", "balance_sheet", "Note 9", "Other Current Assets", 1, 20),
    ("group_name", "Provisions", "balance_sheet", "Note 12", "Provisions", 1, 20),
    ("group_name", "Secured Loans", "balance_sheet", "Note 14", "Borrowings (Secured)", 1, 20),
    ("group_name", "Unsecured Loans", "balance_sheet", "Note 14A", "Borrowings (Unsecured)", 1, 20),
    ("group_name", "Deposits (Asset)", "balance_sheet", "Note 6", "Other Non-Current Assets", 1, 20),
]


@router.post("/seed-defaults")
def seed_default_templates(
    company_id: int = Query(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Seed default Ind AS mapping templates for a company."""
    existing = db.query(MappingTemplate).filter(
        MappingTemplate.is_system == True,
        MappingTemplate.standard == "ind_as",
    ).first()
    if existing:
        return {"detail": "Default templates already exist", "template_id": existing.id}

    tmpl = MappingTemplate(
        company_id=None,
        name="Ind AS Default Mapping",
        description="Standard Ind AS mapping rules for common Tally groups and ledgers",
        standard="ind_as",
        is_system=True,
        is_active=True,
        created_by=current_user.username if current_user else "system",
    )
    db.add(tmpl)
    db.flush()

    for src_type, src_val, target_stmt, note_ref, label, sign, priority in _IND_AS_DEFAULT_RULES:
        db.add(MappingRule(
            template_id=tmpl.id,
            source_type=src_type,
            source_value=src_val,
            target_statement=target_stmt,
            target_note_ref=note_ref,
            target_label=label,
            sign=sign,
            priority=priority,
        ))

    db.commit()
    return {"detail": "Seeded Ind AS default template", "template_id": tmpl.id, "rules_count": len(_IND_AS_DEFAULT_RULES)}
