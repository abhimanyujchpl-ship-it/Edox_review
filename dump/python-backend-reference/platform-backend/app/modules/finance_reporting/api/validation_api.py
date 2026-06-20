"""Validation & Exception Engine API â€” Auto-detect data quality issues."""

from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.modules.finance_reporting.services.validation_engine import run_validations as _run_validations

router = APIRouter(prefix="/api/validation", tags=["Validation"])


@router.get("/run")
def run_validations(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Run all validation checks and return exception report."""
    return _run_validations(db, company_id, period_id)


@router.get("/dashboard")
def validation_dashboard(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get validation dashboard with summary counts."""
    result = _run_validations(db, company_id, period_id)
    summary = result.get("summary", {})

    return {
        "total_exceptions": summary.get("total_issues", summary.get("total", 0)),
        "critical": summary.get("critical", 0),
        "warnings": summary.get("warnings", summary.get("warning", 0)),
        "info": summary.get("info", 0),
        "categories": {
            cat: {
                "count": len(items),
                "severity": items[0]["severity"] if items else "info",
            }
            for cat, items in result.get("exceptions", {}).items()
        },
        "health_score": _compute_health_score(summary),
    }


def _compute_health_score(summary: dict) -> int:
    """Compute data health score (0-100)."""
    score = 100
    score -= summary.get("critical", 0) * 15
    score -= summary.get("warning", 0) * 5
    score -= summary.get("info", 0) * 1
    return max(0, min(100, score))

