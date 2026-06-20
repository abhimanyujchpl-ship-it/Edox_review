from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import require_roles
from app.models.company import Company
from app.models.workspace import Workspace
from app.schemas.company import CompanyCreate, CompanyUpdate, CompanyOut, ReportingEntityCreate
from typing import List, Optional

router = APIRouter(prefix="/api/companies", tags=["Companies"])


def _parse_workspace_header(x_workspace_id: Optional[str]) -> Optional[int]:
    if x_workspace_id is None or str(x_workspace_id).strip() == "":
        return None
    try:
        wid = int(x_workspace_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid X-Workspace-Id header")
    if wid <= 0:
        raise HTTPException(status_code=400, detail="Invalid workspace id")
    return wid


def _resolve_workspace_id(
    db: Session,
    workspace_id: Optional[int],
    x_workspace_id: Optional[str],
    required: bool = False,
) -> Optional[int]:
    wid = workspace_id or _parse_workspace_header(x_workspace_id)

    if wid is None and required:
        ws = db.query(Workspace).order_by(Workspace.id).first()
        if not ws:
            ws = Workspace(name="Default Workspace", is_active=True)
            db.add(ws)
            db.commit()
            db.refresh(ws)
        wid = ws.id

    if wid is not None:
        ws = db.query(Workspace.id).filter(Workspace.id == wid).first()
        if not ws:
            raise HTTPException(status_code=404, detail="Workspace not found")

    return wid


def _normalized_reporting_entity_name(
    reporting_entity_name: Optional[str],
    display_name: Optional[str],
    tally_company_name: Optional[str],
    fallback_id: Optional[int] = None,
) -> str:
    raw = str(reporting_entity_name or "").strip()
    if raw:
        return raw
    display = str(display_name or "").strip()
    if display:
        return display
    tally = str(tally_company_name or "").strip()
    if tally:
        return tally
    if fallback_id is not None:
        return f"Entity-{fallback_id}"
    return "Entity"


def _rebalance_entity_primary(
    db: Session,
    workspace_id: Optional[int],
    entity_name: str,
    preferred_company_id: Optional[int] = None,
) -> None:
    norm = str(entity_name or "").strip().lower()
    if not norm:
        return
    peers = (
        db.query(Company)
        .filter(Company.workspace_id == workspace_id)
        .filter(func.lower(func.trim(func.coalesce(Company.reporting_entity_name, ""))) == norm)
        .order_by(Company.id.asc())
        .all()
    )
    if not peers:
        return
    target_id = None
    if preferred_company_id and any(int(p.id) == int(preferred_company_id) for p in peers):
        target_id = int(preferred_company_id)
    else:
        existing_primary = next((p for p in peers if bool(p.is_primary_reporting_source)), None)
        target_id = int(existing_primary.id) if existing_primary else int(peers[0].id)

    for p in peers:
        p.is_primary_reporting_source = int(p.id) == target_id


def _normalize_optional_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    trimmed = str(value).strip()
    return trimmed or None


@router.get("", response_model=List[CompanyOut])
def list_companies(
    workspace_id: Optional[int] = None,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer"))
):
    wid = _resolve_workspace_id(db, workspace_id, x_workspace_id, required=False)
    q = db.query(Company)
    if wid is not None:
        q = q.filter(Company.workspace_id == wid)
    return [CompanyOut.model_validate(c) for c in q.order_by(Company.id).all()]


@router.post("", response_model=CompanyOut)
def create_company(
    req: CompanyCreate,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    wid = _resolve_workspace_id(db, req.workspace_id, x_workspace_id, required=True)
    payload = req.model_dump()
    payload["workspace_id"] = wid
    payload["reporting_entity_name"] = _normalized_reporting_entity_name(
        payload.get("reporting_entity_name"),
        payload.get("display_name"),
        payload.get("tally_company_name"),
        None,
    )

    company = Company(**payload)
    db.add(company)
    db.flush()

    # Ensure one primary source exists per reporting entity.
    prefer_self = bool(payload.get("is_primary_reporting_source"))
    _rebalance_entity_primary(
        db,
        workspace_id=company.workspace_id,
        entity_name=company.reporting_entity_name,
        preferred_company_id=(company.id if prefer_self else None),
    )

    db.commit()
    db.refresh(company)
    return CompanyOut.model_validate(company)


@router.post("/create-entity")
def create_reporting_entity(
    req: ReportingEntityCreate,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin")),
):
    wid = _resolve_workspace_id(db, req.workspace_id, x_workspace_id, required=True)
    branches = list(req.branches or [])
    if not branches:
        raise HTTPException(status_code=400, detail="At least one branch is required")
    if req.primary_branch_index < 0 or req.primary_branch_index >= len(branches):
        raise HTTPException(status_code=400, detail="Invalid primary_branch_index")

    entity_name = _normalized_reporting_entity_name(
        req.reporting_entity_name,
        req.reporting_entity_name,
        req.reporting_entity_name,
        None,
    )
    if not entity_name:
        raise HTTPException(status_code=400, detail="reporting_entity_name is required")

    seen_codes: set[str] = set()
    created: list[Company] = []
    preferred_company_id: Optional[int] = None

    try:
        for idx, branch in enumerate(branches):
            tally_company_name = str(branch.branch_tally_company_name or "").strip()
            if not tally_company_name:
                raise HTTPException(
                    status_code=400,
                    detail=f"Branch at index {idx} is missing branch_tally_company_name",
                )

            branch_code = _normalize_optional_text(branch.branch_code)
            if branch_code:
                code_key = branch_code.lower()
                if code_key in seen_codes:
                    raise HTTPException(status_code=400, detail=f"Duplicate branch_code: {branch_code}")
                seen_codes.add(code_key)

            company = Company(
                workspace_id=wid,
                display_name=str(branch.display_name or "").strip() or str(branch.branch_name or "").strip() or tally_company_name,
                tally_company_name=tally_company_name,
                tally_host=str(branch.tally_host or "").strip() or req.default_tally_host,
                tally_port=int(branch.tally_port) if branch.tally_port is not None else int(req.default_tally_port),
                sync_frequency_minutes=(
                    int(branch.sync_frequency_minutes)
                    if branch.sync_frequency_minutes is not None
                    else int(req.default_sync_frequency_minutes)
                ),
                sync_from_date=_normalize_optional_text(branch.sync_from_date) or _normalize_optional_text(req.default_sync_from_date),
                default_timezone=req.default_timezone,
                voucher_types_include=req.voucher_types_include,
                voucher_types_exclude=req.voucher_types_exclude,
                raw_xml_retention_days=req.raw_xml_retention_days,
                enable_einvoice=req.enable_einvoice,
                enable_ewaybill=req.enable_ewaybill,
                enable_stock=req.enable_stock,
                enable_cost_centre_extraction=req.enable_cost_centre_extraction,
                gstin=_normalize_optional_text(branch.gstin) or _normalize_optional_text(req.gstin),
                branch_name=_normalize_optional_text(branch.branch_name),
                reporting_entity_name=entity_name,
                branch_code=branch_code,
                is_primary_reporting_source=False,
                notes=_normalize_optional_text(branch.notes) or _normalize_optional_text(req.notes),
            )
            db.add(company)
            db.flush()
            if idx == req.primary_branch_index:
                preferred_company_id = int(company.id)
            created.append(company)

        _rebalance_entity_primary(
            db,
            workspace_id=wid,
            entity_name=entity_name,
            preferred_company_id=preferred_company_id,
        )

        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to create reporting entity: {str(exc)}")

    for c in created:
        db.refresh(c)

    return {
        "reporting_entity_name": entity_name,
        "workspace_id": wid,
        "primary_company_id": preferred_company_id,
        "companies": [CompanyOut.model_validate(c).model_dump() for c in created],
    }


@router.get("/{company_id}", response_model=CompanyOut)
def get_company(
    company_id: int,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin", "operator", "viewer"))
):
    wid = _resolve_workspace_id(db, None, x_workspace_id, required=False)
    q = db.query(Company).filter(Company.id == company_id)
    if wid is not None:
        q = q.filter(Company.workspace_id == wid)
    company = q.first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    return CompanyOut.model_validate(company)


@router.put("/{company_id}", response_model=CompanyOut)
def update_company(
    company_id: int,
    req: CompanyUpdate,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin", "admin"))
):
    wid_scope = _resolve_workspace_id(db, None, x_workspace_id, required=False)
    q = db.query(Company).filter(Company.id == company_id)
    if wid_scope is not None:
        q = q.filter(Company.workspace_id == wid_scope)
    company = q.first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    old_entity_name = _normalized_reporting_entity_name(
        company.reporting_entity_name,
        company.display_name,
        company.tally_company_name,
        int(company.id),
    )

    payload = req.model_dump(exclude_unset=True)
    if "workspace_id" in payload and payload["workspace_id"] is not None:
        _resolve_workspace_id(db, int(payload["workspace_id"]), None, required=False)

    for field, value in payload.items():
        setattr(company, field, value)

    company.reporting_entity_name = _normalized_reporting_entity_name(
        company.reporting_entity_name,
        company.display_name,
        company.tally_company_name,
        int(company.id),
    )

    prefer_self = bool(payload.get("is_primary_reporting_source"))
    _rebalance_entity_primary(
        db,
        workspace_id=company.workspace_id,
        entity_name=company.reporting_entity_name,
        preferred_company_id=(company.id if prefer_self else None),
    )

    # If entity moved/renamed and this company was old primary, ensure old group still has one primary.
    if old_entity_name.strip().lower() != str(company.reporting_entity_name or "").strip().lower():
        _rebalance_entity_primary(
            db,
            workspace_id=company.workspace_id,
            entity_name=old_entity_name,
            preferred_company_id=None,
        )

    db.commit()
    db.refresh(company)
    return CompanyOut.model_validate(company)


@router.delete("/{company_id}")
def delete_company(
    company_id: int,
    x_workspace_id: Optional[str] = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
    current_user=Depends(require_roles("super_admin"))
):
    wid = _resolve_workspace_id(db, None, x_workspace_id, required=False)
    q = db.query(Company).filter(Company.id == company_id)
    if wid is not None:
        q = q.filter(Company.workspace_id == wid)
    company = q.first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    old_workspace_id = company.workspace_id
    old_entity_name = _normalized_reporting_entity_name(
        company.reporting_entity_name,
        company.display_name,
        company.tally_company_name,
        int(company.id),
    )
    db.delete(company)
    db.commit()
    _rebalance_entity_primary(
        db,
        workspace_id=old_workspace_id,
        entity_name=old_entity_name,
        preferred_company_id=None,
    )
    db.commit()
    return {"detail": "Company deleted"}
