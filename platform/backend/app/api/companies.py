from typing import Dict, List, Optional
import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func as sqlfunc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.company import Company
from app.models.masters import VoucherTypeMaster
from app.models.tenancy import EntityBranch, TenantGroup, WorkspaceLicense
from app.models.voucher import VoucherHeader, VoucherTaxLine
from app.schemas.company import (
    BranchCreate,
    BranchOut,
    BranchUpdate,
    CompanyCreate,
    CompanyOut,
    CompanyUpdate,
    EntityWithBranchesOut,
    GroupCreate,
    GroupHierarchyOut,
    GroupOut,
    GroupUpdate,
    LedgerTaxMappingItem,
    LedgerTaxMappingOut,
    LedgerTaxMappingUpdate,
    LicenseOut,
    TenancyHierarchyOut,
    VoucherTypeMappingOut,
    VoucherTypeMappingItem,
    VoucherTypeMappingUpdate,
)

router = APIRouter(prefix="/api/companies", tags=["Companies"])

VOUCHER_CATEGORIES = [
    "sale",
    "purchase",
    "journal",
    "stock_journal",
    "payment",
    "receipt",
    "contra",
    "debit_note",
    "credit_note",
    "delivery_note",
    "receipt_note",
    "order",
    "proforma",
    "other",
]

LEDGER_TAX_TAGS = [
    "normal",
    "rcm",
    "import",
    "ignore",
]

DEFAULT_LICENSE_NAME = "Default License"
DEFAULT_LICENSE_OWNER = "sai"
DEFAULT_GROUP_NAME = "Default Group"
DEFAULT_GROUP_CODE = "DEF"


def _normalize_voucher_category(value: str | None) -> str | None:
    if not value:
        return None
    txt = value.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "sales": "sale",
        "purchases": "purchase",
        "stockjournal": "stock_journal",
        "debitnote": "debit_note",
        "creditnote": "credit_note",
        "deliverynote": "delivery_note",
        "receiptnote": "receipt_note",
    }
    txt = aliases.get(txt, txt)
    return txt if txt in VOUCHER_CATEGORIES else None


def _suggest_voucher_category(voucher_type: str | None, parent: str | None) -> str | None:
    txt = f"{voucher_type or ''} {parent or ''}".strip().lower()
    if not txt:
        return None

    priority_checks = [
        ("purchase order", "order"),
        ("sales order", "order"),
        ("order", "order"),
        ("proforma", "proforma"),
        ("stock journal", "stock_journal"),
        ("debit note", "debit_note"),
        ("credit note", "credit_note"),
        ("delivery note", "delivery_note"),
        ("delivery challan", "delivery_note"),
        ("receipt note", "receipt_note"),
        ("payment", "payment"),
        ("receipt", "receipt"),
        ("contra", "contra"),
        ("journal", "journal"),
        ("sales", "sale"),
        ("sale", "sale"),
        ("purchases", "purchase"),
        ("purchase", "purchase"),
    ]
    for needle, category in priority_checks:
        if needle in txt:
            return category
    return None


def _load_company_mapping(company: Company) -> Dict[str, str]:
    raw = company.voucher_type_category_map or {}
    if not isinstance(raw, dict):
        return {}
    cleaned: Dict[str, str] = {}
    for key, value in raw.items():
        if not isinstance(key, str):
            continue
        category = _normalize_voucher_category(value if isinstance(value, str) else None)
        if not category:
            continue
        clean_key = key.strip()
        if not clean_key:
            continue
        cleaned[clean_key] = category
    return cleaned


def _normalize_ledger_key(name: str | None) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def _normalize_ledger_tax_tag(value: str | None) -> str | None:
    if not value:
        return None
    txt = value.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "gst": "normal",
        "tax": "normal",
        "default": "normal",
        "auto": "normal",
    }
    txt = aliases.get(txt, txt)
    return txt if txt in LEDGER_TAX_TAGS else None


def _load_company_ledger_tax_tag_map(company: Company) -> Dict[str, str]:
    raw = company.ledger_tax_tag_map or {}
    if not isinstance(raw, dict):
        return {}
    cleaned: Dict[str, str] = {}
    for key, value in raw.items():
        if not isinstance(key, str):
            continue
        ledger_name = key.strip()
        if not ledger_name:
            continue
        tag = _normalize_ledger_tax_tag(value if isinstance(value, str) else None)
        if not tag:
            continue
        cleaned[ledger_name] = tag
    return cleaned


def _suggest_ledger_tax_tag(ledger_name: str | None, tax_type: str | None) -> str | None:
    txt = re.sub(r"[^A-Z0-9]+", " ", f"{ledger_name or ''} {tax_type or ''}".upper()).strip()
    padded = f" {txt} "
    if (
        " RCM " in padded
        or " REVERSE CHARGE " in padded
        or " REVERSECHARGE " in padded
        or " REV CHARGE " in padded
    ):
        return "rcm"
    if (
        " IMPORT " in padded
        or " CUSTOMS " in padded
        or " BILL OF ENTRY " in padded
        or " BOE " in padded
        or " OVERSEAS " in padded
    ):
        return "import"
    return "normal"


def _clean_optional_text(value: Optional[str], uppercase: bool = False) -> Optional[str]:
    if value is None:
        return None
    txt = value.strip()
    if not txt:
        return None
    return txt.upper() if uppercase else txt


def _get_default_workspace(db: Session) -> WorkspaceLicense:
    workspace = db.query(WorkspaceLicense).order_by(WorkspaceLicense.id).first()
    if workspace:
        return workspace
    workspace = WorkspaceLicense(
        license_name=DEFAULT_LICENSE_NAME,
        owner_username=DEFAULT_LICENSE_OWNER,
        is_active=True,
    )
    db.add(workspace)
    db.flush()
    return workspace


def _resolve_workspace(db: Session, workspace_id: Optional[int]) -> WorkspaceLicense:
    if workspace_id:
        workspace = db.query(WorkspaceLicense).filter(WorkspaceLicense.id == workspace_id).first()
        if not workspace:
            raise HTTPException(status_code=404, detail="License not found")
        return workspace
    return _get_default_workspace(db)


def _get_default_group(db: Session, workspace_id: int) -> TenantGroup:
    group = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace_id)
        .order_by(TenantGroup.id)
        .first()
    )
    if group:
        return group
    group = TenantGroup(
        workspace_id=workspace_id,
        name=DEFAULT_GROUP_NAME,
        series_code=DEFAULT_GROUP_CODE,
        is_active=True,
    )
    db.add(group)
    db.flush()
    return group


def _resolve_group(db: Session, workspace_id: int, group_id: Optional[int]) -> TenantGroup:
    if group_id:
        group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
        if not group:
            raise HTTPException(status_code=404, detail="Group not found")
        if group.workspace_id != workspace_id:
            raise HTTPException(status_code=400, detail="Group does not belong to selected license")
        return group
    return _get_default_group(db, workspace_id)


def _ensure_branch_consistency(db: Session, entity: Company) -> List[EntityBranch]:
    branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == entity.id)
        .order_by(EntityBranch.id)
        .all()
    )
    if not branches:
        seed_name = _clean_optional_text(entity.branch_name) or entity.display_name
        branch = EntityBranch(
            entity_id=entity.id,
            branch_name=seed_name,
            branch_code=None,
            is_primary=True,
            is_active=True,
        )
        db.add(branch)
        db.flush()
        branches = [branch]

    primary = next((branch for branch in branches if branch.is_primary), None)
    if primary is None:
        primary = branches[0]
        primary.is_primary = True
    for branch in branches:
        if branch.id != primary.id and branch.is_primary:
            branch.is_primary = False

    entity.branch_name = primary.branch_name
    if len(branches) > 1:
        entity.has_multiple_branches = True
    elif entity.has_multiple_branches is None:
        entity.has_multiple_branches = False
    return branches


def _company_to_out(
    company: Company,
    workspace_by_id: Dict[int, WorkspaceLicense],
    group_by_id: Dict[int, TenantGroup],
) -> CompanyOut:
    base = CompanyOut.model_validate(company)
    workspace = workspace_by_id.get(company.workspace_id or -1)
    group = group_by_id.get(company.group_id or -1)
    return base.model_copy(
        update={
            "workspace_name": workspace.license_name if workspace else None,
            "group_name": group.name if group else None,
            "group_series_code": group.series_code if group else None,
        }
    )


def _workspace_group_maps(db: Session) -> tuple[Dict[int, WorkspaceLicense], Dict[int, TenantGroup]]:
    workspace_rows = db.query(WorkspaceLicense).all()
    group_rows = db.query(TenantGroup).all()
    return (
        {row.id: row for row in workspace_rows},
        {row.id: row for row in group_rows},
    )


@router.get("/license", response_model=LicenseOut)
def get_license(db: Session = Depends(get_db)):
    workspace = _get_default_workspace(db)
    db.commit()
    db.refresh(workspace)
    return LicenseOut.model_validate(workspace)


@router.get("/groups", response_model=List[GroupOut])
def list_groups(workspace_id: Optional[int] = None, db: Session = Depends(get_db)):
    workspace = _resolve_workspace(db, workspace_id)
    groups = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace.id)
        .order_by(TenantGroup.name.asc(), TenantGroup.id.asc())
        .all()
    )
    return [GroupOut.model_validate(group) for group in groups]


@router.post("/groups", response_model=GroupOut)
def create_group(req: GroupCreate, db: Session = Depends(get_db)):
    workspace = _resolve_workspace(db, req.workspace_id)
    name = _clean_optional_text(req.name)
    series_code = _clean_optional_text(req.series_code, uppercase=True)
    if not name or not series_code:
        raise HTTPException(status_code=400, detail="Group name and series code are required")

    exists = (
        db.query(TenantGroup.id)
        .filter(TenantGroup.workspace_id == workspace.id)
        .filter(sqlfunc.lower(TenantGroup.name) == name.lower())
        .first()
    )
    if exists:
        raise HTTPException(status_code=400, detail="Group name already exists for this license")

    exists_code = (
        db.query(TenantGroup.id)
        .filter(TenantGroup.workspace_id == workspace.id)
        .filter(sqlfunc.lower(TenantGroup.series_code) == series_code.lower())
        .first()
    )
    if exists_code:
        raise HTTPException(status_code=400, detail="Series code already exists for this license")

    group = TenantGroup(
        workspace_id=workspace.id,
        name=name,
        series_code=series_code,
        is_active=True,
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return GroupOut.model_validate(group)


@router.put("/groups/{group_id}", response_model=GroupOut)
def update_group(group_id: int, req: GroupUpdate, db: Session = Depends(get_db)):
    group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="Group not found")

    payload = req.model_dump(exclude_unset=True)
    if "name" in payload:
        name = _clean_optional_text(payload["name"])
        if not name:
            raise HTTPException(status_code=400, detail="Group name cannot be empty")
        exists = (
            db.query(TenantGroup.id)
            .filter(TenantGroup.workspace_id == group.workspace_id)
            .filter(sqlfunc.lower(TenantGroup.name) == name.lower())
            .filter(TenantGroup.id != group.id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=400, detail="Group name already exists for this license")
        group.name = name

    if "series_code" in payload:
        code = _clean_optional_text(payload["series_code"], uppercase=True)
        if not code:
            raise HTTPException(status_code=400, detail="Series code cannot be empty")
        exists = (
            db.query(TenantGroup.id)
            .filter(TenantGroup.workspace_id == group.workspace_id)
            .filter(sqlfunc.lower(TenantGroup.series_code) == code.lower())
            .filter(TenantGroup.id != group.id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=400, detail="Series code already exists for this license")
        group.series_code = code

    if "is_active" in payload:
        group.is_active = bool(payload["is_active"])

    db.commit()
    db.refresh(group)
    return GroupOut.model_validate(group)


@router.delete("/groups/{group_id}")
def delete_group(group_id: int, db: Session = Depends(get_db)):
    group = db.query(TenantGroup).filter(TenantGroup.id == group_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="Group not found")

    entity_exists = db.query(Company.id).filter(Company.group_id == group_id).first()
    if entity_exists:
        raise HTTPException(status_code=400, detail="Cannot delete group while entities are mapped to it")

    db.delete(group)
    db.commit()
    return {"detail": "Group deleted"}


@router.get("/hierarchy", response_model=TenancyHierarchyOut)
def hierarchy(workspace_id: Optional[int] = None, db: Session = Depends(get_db)):
    workspace = _resolve_workspace(db, workspace_id)
    groups = (
        db.query(TenantGroup)
        .filter(TenantGroup.workspace_id == workspace.id)
        .order_by(TenantGroup.name.asc(), TenantGroup.id.asc())
        .all()
    )

    entities = (
        db.query(Company)
        .filter(Company.workspace_id == workspace.id)
        .order_by(Company.group_id.asc().nullslast(), Company.display_name.asc(), Company.id.asc())
        .all()
    )
    entity_ids = [entity.id for entity in entities]
    branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id.in_(entity_ids))
        .order_by(EntityBranch.entity_id.asc(), EntityBranch.is_primary.desc(), EntityBranch.id.asc())
        .all()
        if entity_ids
        else []
    )

    branch_map: Dict[int, List[EntityBranch]] = {}
    for branch in branches:
        branch_map.setdefault(branch.entity_id, []).append(branch)

    workspace_by_id, group_by_id = _workspace_group_maps(db)
    entities_by_group: Dict[int, List[Company]] = {}
    for entity in entities:
        if entity.group_id is None:
            continue
        entities_by_group.setdefault(entity.group_id, []).append(entity)

    groups_out: List[GroupHierarchyOut] = []
    for group in groups:
        group_entities: List[EntityWithBranchesOut] = []
        for entity in entities_by_group.get(group.id, []):
            entity_out = _company_to_out(entity, workspace_by_id, group_by_id)
            entity_branches = [BranchOut.model_validate(branch) for branch in branch_map.get(entity.id, [])]
            group_entities.append(EntityWithBranchesOut(entity=entity_out, branches=entity_branches))
        groups_out.append(
            GroupHierarchyOut(
                group=GroupOut.model_validate(group),
                entities=group_entities,
            )
        )

    return TenancyHierarchyOut(
        license=LicenseOut.model_validate(workspace),
        groups=groups_out,
    )


@router.get("", response_model=List[CompanyOut])
def list_companies(
    workspace_id: Optional[int] = None,
    group_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    workspace = _resolve_workspace(db, workspace_id)
    query = db.query(Company).filter(Company.workspace_id == workspace.id)
    if group_id:
        query = query.filter(Company.group_id == group_id)
    companies = query.order_by(Company.id).all()
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return [_company_to_out(company, workspace_by_id, group_by_id) for company in companies]


@router.post("", response_model=CompanyOut)
def create_company(req: CompanyCreate, db: Session = Depends(get_db)):
    payload = req.model_dump()
    workspace = _resolve_workspace(db, payload.get("workspace_id"))
    group = _resolve_group(db, workspace.id, payload.get("group_id"))

    payload["workspace_id"] = workspace.id
    payload["group_id"] = group.id
    payload["entity_code"] = _clean_optional_text(payload.get("entity_code"), uppercase=True)
    payload["branch_name"] = _clean_optional_text(payload.get("branch_name")) or payload["display_name"].strip()
    payload["notes"] = _clean_optional_text(payload.get("notes"))
    payload["gstin"] = _clean_optional_text(payload.get("gstin"), uppercase=True)

    company = Company(**payload)
    db.add(company)
    db.flush()

    # Keep branch bootstrap in one place. With autoflush disabled, inserting
    # here and again inside _ensure_branch_consistency can create duplicates.
    _ensure_branch_consistency(db, company)

    db.commit()
    db.refresh(company)
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id)


@router.get("/{company_id}", response_model=CompanyOut)
def get_company(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id)


@router.put("/{company_id}", response_model=CompanyOut)
def update_company(company_id: int, req: CompanyUpdate, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    payload = req.model_dump(exclude_unset=True)
    workspace_specified = "workspace_id" in payload
    group_specified = "group_id" in payload
    workspace_value = payload.pop("workspace_id", None)
    group_value = payload.pop("group_id", None)

    if workspace_specified or group_specified:
        target_workspace = _resolve_workspace(db, workspace_value if workspace_specified else company.workspace_id)
        target_group = _resolve_group(db, target_workspace.id, group_value if group_specified else company.group_id)
        company.workspace_id = target_workspace.id
        company.group_id = target_group.id

    if payload.get("entity_code", None) is not None:
        payload["entity_code"] = _clean_optional_text(payload.get("entity_code"), uppercase=True)
    if payload.get("notes", None) is not None:
        payload["notes"] = _clean_optional_text(payload.get("notes"))
    if payload.get("gstin", None) is not None:
        payload["gstin"] = _clean_optional_text(payload.get("gstin"), uppercase=True)
    if payload.get("branch_name", None) is not None:
        payload["branch_name"] = _clean_optional_text(payload.get("branch_name"))

    if payload.get("has_multiple_branches") is False:
        branch_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company.id).count()
        if branch_count > 1:
            raise HTTPException(
                status_code=400,
                detail="Cannot mark entity as single-branch while multiple branches exist. Remove extra branches first.",
            )

    for field, value in payload.items():
        setattr(company, field, value)

    if "branch_name" in payload and payload["branch_name"]:
        primary = (
            db.query(EntityBranch)
            .filter(EntityBranch.entity_id == company.id, EntityBranch.is_primary == True)  # noqa: E712
            .order_by(EntityBranch.id.asc())
            .first()
        )
        if primary:
            primary.branch_name = payload["branch_name"]

    _ensure_branch_consistency(db, company)
    db.commit()
    db.refresh(company)
    workspace_by_id, group_by_id = _workspace_group_maps(db)
    return _company_to_out(company, workspace_by_id, group_by_id)


@router.delete("/{company_id}")
def delete_company(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    db.delete(company)
    db.commit()
    return {"detail": "Company deleted"}


@router.get("/{company_id}/branches", response_model=List[BranchOut])
def list_entity_branches(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    branches = _ensure_branch_consistency(db, company)
    db.commit()
    for branch in branches:
        db.refresh(branch)
    return [BranchOut.model_validate(branch) for branch in branches]


@router.post("/{company_id}/branches", response_model=BranchOut)
def create_entity_branch(company_id: int, req: BranchCreate, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    branch_name = _clean_optional_text(req.branch_name)
    if not branch_name:
        raise HTTPException(status_code=400, detail="Branch name is required")
    branch_code = _clean_optional_text(req.branch_code, uppercase=True)

    duplicate_name = (
        db.query(EntityBranch.id)
        .filter(EntityBranch.entity_id == company_id)
        .filter(sqlfunc.lower(EntityBranch.branch_name) == branch_name.lower())
        .first()
    )
    if duplicate_name:
        raise HTTPException(status_code=400, detail="Branch name already exists for this entity")

    if branch_code:
        duplicate_code = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.entity_id == company_id)
            .filter(EntityBranch.branch_code.isnot(None))
            .filter(sqlfunc.lower(EntityBranch.branch_code) == branch_code.lower())
            .first()
        )
        if duplicate_code:
            raise HTTPException(status_code=400, detail="Branch code already exists for this entity")

    existing_branches = (
        db.query(EntityBranch)
        .filter(EntityBranch.entity_id == company_id)
        .order_by(EntityBranch.id.asc())
        .all()
    )
    if req.is_primary:
        for existing in existing_branches:
            existing.is_primary = False

    branch = EntityBranch(
        entity_id=company_id,
        branch_name=branch_name,
        branch_code=branch_code,
        is_primary=req.is_primary or len(existing_branches) == 0,
        is_active=req.is_active,
    )
    db.add(branch)
    db.flush()

    company.has_multiple_branches = True if len(existing_branches) >= 1 else bool(company.has_multiple_branches)
    _ensure_branch_consistency(db, company)

    db.commit()
    db.refresh(branch)
    return BranchOut.model_validate(branch)


@router.put("/{company_id}/branches/{branch_id}", response_model=BranchOut)
def update_entity_branch(company_id: int, branch_id: int, req: BranchUpdate, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found")

    payload = req.model_dump(exclude_unset=True)
    if "branch_name" in payload:
        branch_name = _clean_optional_text(payload["branch_name"])
        if not branch_name:
            raise HTTPException(status_code=400, detail="Branch name cannot be empty")
        duplicate = (
            db.query(EntityBranch.id)
            .filter(EntityBranch.entity_id == company_id)
            .filter(sqlfunc.lower(EntityBranch.branch_name) == branch_name.lower())
            .filter(EntityBranch.id != branch_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=400, detail="Branch name already exists for this entity")
        branch.branch_name = branch_name

    if "branch_code" in payload:
        branch_code = _clean_optional_text(payload["branch_code"], uppercase=True)
        if branch_code:
            duplicate = (
                db.query(EntityBranch.id)
                .filter(EntityBranch.entity_id == company_id)
                .filter(EntityBranch.branch_code.isnot(None))
                .filter(sqlfunc.lower(EntityBranch.branch_code) == branch_code.lower())
                .filter(EntityBranch.id != branch_id)
                .first()
            )
            if duplicate:
                raise HTTPException(status_code=400, detail="Branch code already exists for this entity")
        branch.branch_code = branch_code

    if payload.get("is_primary") is True:
        db.query(EntityBranch).filter(
            EntityBranch.entity_id == company_id,
            EntityBranch.id != branch_id,
            EntityBranch.is_primary == True,  # noqa: E712
        ).update({"is_primary": False}, synchronize_session=False)
        branch.is_primary = True

    if "is_active" in payload:
        branch.is_active = bool(payload["is_active"])

    _ensure_branch_consistency(db, company)
    db.commit()
    db.refresh(branch)
    return BranchOut.model_validate(branch)


@router.delete("/{company_id}/branches/{branch_id}")
def delete_entity_branch(company_id: int, branch_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    branch = (
        db.query(EntityBranch)
        .filter(EntityBranch.id == branch_id, EntityBranch.entity_id == company_id)
        .first()
    )
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found")

    total_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company_id).count()
    if total_count <= 1:
        raise HTTPException(status_code=400, detail="At least one branch must remain for an entity")

    was_primary = branch.is_primary
    db.delete(branch)
    db.flush()

    if was_primary:
        next_branch = (
            db.query(EntityBranch)
            .filter(EntityBranch.entity_id == company_id)
            .order_by(EntityBranch.id.asc())
            .first()
        )
        if next_branch:
            next_branch.is_primary = True
            company.branch_name = next_branch.branch_name

    remaining_count = db.query(EntityBranch).filter(EntityBranch.entity_id == company_id).count()
    if remaining_count <= 1:
        company.has_multiple_branches = False

    _ensure_branch_consistency(db, company)
    db.commit()
    return {"detail": "Branch deleted"}


@router.get("/{company_id}/voucher-type-mapping", response_model=VoucherTypeMappingOut)
def voucher_type_mapping(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    mapping = _load_company_mapping(company)
    parent_map = dict(
        db.query(VoucherTypeMaster.name, VoucherTypeMaster.parent)
        .filter(VoucherTypeMaster.company_id == company_id)
        .all()
    )
    type_names = {name for name in parent_map.keys() if isinstance(name, str) and name.strip()}
    type_names.update(
        vt
        for (vt,) in (
            db.query(VoucherHeader.voucher_type)
            .filter(VoucherHeader.company_id == company_id)
            .filter(VoucherHeader.voucher_type.isnot(None))
            .distinct()
            .all()
        )
        if isinstance(vt, str) and vt.strip()
    )

    items: list[VoucherTypeMappingItem] = []
    for voucher_type in sorted(type_names, key=lambda s: s.lower()):
        parent = parent_map.get(voucher_type)
        mapped = mapping.get(voucher_type)
        suggested = _suggest_voucher_category(voucher_type, parent)
        effective = mapped or suggested
        source = "mapped" if mapped else ("suggested" if suggested else "unmapped")
        items.append(
            VoucherTypeMappingItem(
                voucher_type=voucher_type,
                parent=parent,
                mapped_category=mapped,
                suggested_category=suggested,
                effective_category=effective,
                source=source,
            )
        )

    return VoucherTypeMappingOut(
        company_id=company_id,
        categories=VOUCHER_CATEGORIES,
        items=items,
        updated_at=company.updated_at,
    )


@router.put("/{company_id}/voucher-type-mapping", response_model=VoucherTypeMappingOut)
def update_voucher_type_mapping(company_id: int, req: VoucherTypeMappingUpdate, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    cleaned: Dict[str, str] = {}
    for key, value in (req.mapping or {}).items():
        if not isinstance(key, str):
            continue
        voucher_type = key.strip()
        if not voucher_type:
            continue
        category = _normalize_voucher_category(value if isinstance(value, str) else None)
        if not category:
            continue
        cleaned[voucher_type] = category

    company.voucher_type_category_map = cleaned or None
    db.commit()
    db.refresh(company)
    return voucher_type_mapping(company_id=company_id, db=db)


@router.get("/{company_id}/ledger-tax-mapping", response_model=LedgerTaxMappingOut)
def ledger_tax_mapping(company_id: int, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    mapping = _load_company_ledger_tax_tag_map(company)
    normalized_mapping = {_normalize_ledger_key(k): v for k, v in mapping.items()}

    tax_rows = (
        db.query(
            VoucherTaxLine.ledger_name,
            VoucherTaxLine.tax_type,
            sqlfunc.count(VoucherTaxLine.id),
        )
        .join(VoucherHeader, VoucherHeader.id == VoucherTaxLine.voucher_id)
        .filter(VoucherHeader.company_id == company_id)
        .filter(VoucherTaxLine.ledger_name.isnot(None))
        .group_by(VoucherTaxLine.ledger_name, VoucherTaxLine.tax_type)
        .all()
    )

    grouped: Dict[str, Dict[str, object]] = {}
    for ledger_name, tax_type, count_rows in tax_rows:
        name = (ledger_name or "").strip()
        if not name:
            continue
        slot = grouped.setdefault(
            name,
            {
                "tax_types": set(),
                "voucher_count": 0,
                "suggested_tag": None,
            },
        )
        if isinstance(tax_type, str) and tax_type.strip():
            cast_set: set[str] = slot["tax_types"]  # type: ignore[assignment]
            cast_set.add(tax_type.strip().upper())
        slot["voucher_count"] = int(slot["voucher_count"]) + int(count_rows or 0)
        suggested = _suggest_ledger_tax_tag(name, tax_type if isinstance(tax_type, str) else None)
        if slot["suggested_tag"] != "rcm":
            if suggested == "rcm" or (suggested == "import" and slot["suggested_tag"] not in ("rcm", "import")):
                slot["suggested_tag"] = suggested
            elif not slot["suggested_tag"]:
                slot["suggested_tag"] = suggested

    for mapped_ledger in mapping.keys():
        grouped.setdefault(
            mapped_ledger,
            {
                "tax_types": set(),
                "voucher_count": 0,
                "suggested_tag": _suggest_ledger_tax_tag(mapped_ledger, None),
            },
        )

    items: list[LedgerTaxMappingItem] = []
    for ledger_name in sorted(grouped.keys(), key=lambda s: s.lower()):
        row = grouped[ledger_name]
        mapped_tag = normalized_mapping.get(_normalize_ledger_key(ledger_name))
        suggested_tag = row.get("suggested_tag")
        effective_tag = mapped_tag or suggested_tag
        source = "mapped" if mapped_tag else ("suggested" if suggested_tag else "unmapped")
        tax_types = sorted(list(row.get("tax_types") or []))
        voucher_count = int(row.get("voucher_count") or 0)
        items.append(
            LedgerTaxMappingItem(
                ledger_name=ledger_name,
                tax_types=tax_types,
                voucher_count=voucher_count,
                mapped_tag=mapped_tag,
                suggested_tag=suggested_tag if isinstance(suggested_tag, str) else None,
                effective_tag=effective_tag if isinstance(effective_tag, str) else None,
                source=source,
            )
        )

    return LedgerTaxMappingOut(
        company_id=company_id,
        tags=LEDGER_TAX_TAGS,
        items=items,
        updated_at=company.updated_at,
    )


@router.put("/{company_id}/ledger-tax-mapping", response_model=LedgerTaxMappingOut)
def update_ledger_tax_mapping(company_id: int, req: LedgerTaxMappingUpdate, db: Session = Depends(get_db)):
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    cleaned: Dict[str, str] = {}
    for key, value in (req.mapping or {}).items():
        if not isinstance(key, str):
            continue
        ledger_name = key.strip()
        if not ledger_name:
            continue
        tag = _normalize_ledger_tax_tag(value if isinstance(value, str) else None)
        if not tag:
            continue
        cleaned[ledger_name] = tag

    company.ledger_tax_tag_map = cleaned or None
    db.commit()
    db.refresh(company)
    return ledger_tax_mapping(company_id=company_id, db=db)
