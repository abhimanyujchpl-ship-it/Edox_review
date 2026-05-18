"""Schedules & Annexure API â€” Auto-generated financial schedules."""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.modules.finance_reporting.services.schedule_engine import generate_all_schedules
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)

router = APIRouter(prefix="/api/schedules", tags=["Schedules"])


def _normalize_basis_or_400(financial_basis: str) -> str:
    try:
        return normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.get("/generate")
def generate_schedules(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate all schedules/annexures for the company."""
    return generate_all_schedules(
        db,
        company_id,
        period_id,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/fixed-assets")
def fixed_asset_schedule(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate fixed assets schedule."""
    from app.modules.finance_reporting.services.schedule_engine import generate_fixed_asset_schedule
    return generate_fixed_asset_schedule(
        db,
        company_id,
        period_id,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/depreciation")
def depreciation_schedule(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate depreciation schedule."""
    from app.modules.finance_reporting.services.schedule_engine import generate_depreciation_schedule
    return generate_depreciation_schedule(
        db,
        company_id,
        period_id,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/borrowings")
def borrowing_schedule(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate borrowings schedule."""
    from app.modules.finance_reporting.services.schedule_engine import generate_borrowing_schedule
    return generate_borrowing_schedule(
        db,
        company_id,
        period_id,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/investments")
def investment_schedule(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate investments schedule."""
    from app.modules.finance_reporting.services.schedule_engine import generate_investment_schedule
    return generate_investment_schedule(
        db,
        company_id,
        period_id,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/provisions")
def provision_schedule(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate provisions schedule."""
    _normalize_basis_or_400(financial_basis)
    from app.modules.finance_reporting.services.schedule_engine import generate_provision_schedule
    return generate_provision_schedule(db, company_id, period_id)


@router.get("/ageing")
def ageing_report(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    report_type: str = Query("receivables"),  # receivables / payables
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate trade receivables/payables ageing report."""
    from app.modules.finance_reporting.services.schedule_engine import generate_ageing_report
    return generate_ageing_report(
        db,
        company_id,
        period_id,
        report_type=report_type,
        financial_basis=_normalize_basis_or_400(financial_basis),
    )


@router.get("/msme")
def msme_disclosure(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate MSME disclosure report."""
    _normalize_basis_or_400(financial_basis)
    from app.modules.finance_reporting.services.schedule_engine import generate_msme_disclosure
    return generate_msme_disclosure(db, company_id, period_id)


@router.get("/related-party")
def related_party(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate related party disclosure."""
    _normalize_basis_or_400(financial_basis)
    from app.modules.finance_reporting.services.schedule_engine import generate_related_party
    return generate_related_party(db, company_id, period_id)

