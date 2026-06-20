"""Analytics & Insights API â€” KPIs, variance, trends, ratios."""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.financial import FinancialPeriod
from app.modules.finance_reporting.services.analytics_engine import (
    compute_kpis,
    compute_variance_analysis,
    compute_trend_analysis,
    generate_insights,
)

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


def _resolve_period_id(db: Session, company_id: int, period_id: Optional[int]) -> int:
    """Resolve period_id: use given value or find latest for company."""
    if period_id:
        return period_id
    period = (
        db.query(FinancialPeriod)
        .filter(FinancialPeriod.company_id == company_id)
        .order_by(FinancialPeriod.start_date.desc())
        .first()
    )
    if not period:
        raise HTTPException(404, "No financial period found for this company. Run financials first.")
    return period.id


@router.get("/kpis")
def kpi_dashboard(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get KPI dashboard (margins, ratios, working capital, etc.)."""
    pid = _resolve_period_id(db, company_id, period_id)
    return compute_kpis(db, company_id, pid)


@router.get("/variance")
def variance_analysis(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Compare current period vs prior â€” shows variance (absolute + %)."""
    pid = _resolve_period_id(db, company_id, period_id)
    return compute_variance_analysis(db, company_id, pid)


@router.get("/trends")
def trend_analysis(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get monthly trend data (revenue, expenses, profit) over a date range."""
    pid = _resolve_period_id(db, company_id, period_id)
    return compute_trend_analysis(db, company_id, pid)


@router.get("/insights")
def auto_insights(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate automated text insights based on financial data."""
    pid = _resolve_period_id(db, company_id, period_id)
    return generate_insights(db, company_id, pid)

