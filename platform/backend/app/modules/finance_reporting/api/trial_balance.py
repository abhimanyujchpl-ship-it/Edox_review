"""Trial Balance API â€” Generate, view, version, and manage trial balances."""

from datetime import date
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.core.company_scope import get_company_scope_ids
from app.models.trial_balance import TrialBalance, TrialBalanceLine, TBVersion, PeriodLock
from app.modules.finance_reporting.services.trial_balance_engine import (
    generate_trial_balance,
    get_trial_balance_data,
    update_tb_status,
)
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)

router = APIRouter(prefix="/api/trial-balance", tags=["Trial Balance"])


# â”€â”€ Schemas â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

class TBGenerateRequest(BaseModel):
    company_id: int
    financial_basis: str = DEFAULT_FINANCIAL_BASIS
    from_date: date
    to_date: date
    name: str
    period_id: Optional[int] = None
    include_adjustments: bool = False

class TBOut(BaseModel):
    id: int
    company_id: int
    financial_basis: str
    name: str
    as_on_date: date
    from_date: date
    to_date: date
    status: str
    version: int
    total_debit: float
    total_credit: float
    difference: float
    is_balanced: bool
    generated_by: Optional[str] = None
    class Config:
        from_attributes = True

class TBStatusUpdate(BaseModel):
    status: str  # reviewed / final / draft
    reason: Optional[str] = None

class PeriodLockRequest(BaseModel):
    company_id: int
    financial_basis: str = DEFAULT_FINANCIAL_BASIS
    period_year: int
    period_month: int  # 0 = full year
    reason: Optional[str] = None

class PeriodUnlockRequest(BaseModel):
    reason: Optional[str] = None


# â”€â”€ Trial Balance CRUD â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

@router.post("/generate")
def generate_tb(
    req: TBGenerateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Generate a new trial balance from voucher data."""
    try:
        basis_key = normalize_financial_basis(req.financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    company_ids = get_company_scope_ids(db, int(req.company_id), active_only=False)
    # Check period lock
    lock = (
        db.query(PeriodLock)
        .filter(
            PeriodLock.company_id.in_(company_ids),
            PeriodLock.financial_basis == basis_key,
            PeriodLock.period_year == req.to_date.year,
            PeriodLock.period_month.in_([0, req.to_date.month]),
            PeriodLock.is_locked == True,
        )
        .first()
    )
    if lock:
        raise HTTPException(423, f"Period {lock.period_year}-{lock.period_month:02d} is locked. Unlock first.")

    result = generate_trial_balance(
        db=db,
        company_id=req.company_id,
        from_date=req.from_date,
        to_date=req.to_date,
        name=req.name,
        generated_by=current_user.username if current_user else None,
        period_id=req.period_id,
        include_adjustments=req.include_adjustments,
        financial_basis=basis_key,
    )
    return result


@router.get("/list", response_model=List[TBOut])
def list_trial_balances(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List all trial balances for a company."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    return (
        db.query(TrialBalance)
        .filter(
            TrialBalance.company_id.in_(company_ids),
            TrialBalance.financial_basis == basis_key,
        )
        .order_by(TrialBalance.created_at.desc())
        .all()
    )


@router.get("/{tb_id}")
def get_tb(
    tb_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get full trial balance with all lines."""
    try:
        return get_trial_balance_data(db, tb_id)
    except ValueError as e:
        raise HTTPException(404, str(e))


@router.put("/{tb_id}/status")
def change_tb_status(
    tb_id: int,
    req: TBStatusUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Change trial balance status (draft â†’ reviewed â†’ final)."""
    try:
        return update_tb_status(
            db, tb_id, req.status,
            changed_by=current_user.username if current_user else None,
            reason=req.reason,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.delete("/{tb_id}")
def delete_tb(
    tb_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Delete a draft trial balance."""
    tb = db.query(TrialBalance).filter(TrialBalance.id == tb_id).first()
    if not tb:
        raise HTTPException(404, "Trial balance not found")
    if tb.status == "final":
        raise HTTPException(400, "Cannot delete a finalized trial balance")
    db.delete(tb)
    db.commit()
    return {"detail": "Deleted"}


@router.get("/{tb_id}/versions")
def get_tb_versions(
    tb_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get version history for a trial balance."""
    versions = (
        db.query(TBVersion)
        .filter(TBVersion.trial_balance_id == tb_id)
        .order_by(TBVersion.version_number.desc())
        .all()
    )
    return [
        {
            "id": v.id,
            "version_number": v.version_number,
            "status": v.status,
            "changed_by": v.changed_by,
            "change_reason": v.change_reason,
            "created_at": str(v.created_at) if v.created_at else None,
        }
        for v in versions
    ]


# â”€â”€ Period Locking â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

@router.post("/period-locks")
def lock_period(
    req: PeriodLockRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Lock a period (month/year) to prevent changes."""
    try:
        basis_key = normalize_financial_basis(req.financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    existing = (
        db.query(PeriodLock)
        .filter(
            PeriodLock.company_id == req.company_id,
            PeriodLock.financial_basis == basis_key,
            PeriodLock.period_year == req.period_year,
            PeriodLock.period_month == req.period_month,
        )
        .first()
    )
    if existing:
        if existing.is_locked:
            raise HTTPException(400, "Period is already locked")
        existing.is_locked = True
        existing.locked_by = current_user.username if current_user else None
        existing.reason = req.reason
        db.commit()
        return {"detail": "Period re-locked"}

    lock = PeriodLock(
        company_id=req.company_id,
        financial_basis=basis_key,
        period_year=req.period_year,
        period_month=req.period_month,
        locked_by=current_user.username if current_user else None,
        reason=req.reason,
    )
    db.add(lock)
    db.commit()
    return {"detail": f"Period {req.period_year}-{req.period_month:02d} locked"}


@router.put("/period-locks/{lock_id}/unlock")
def unlock_period(
    lock_id: int,
    req: PeriodUnlockRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Unlock a period (requires admin/super_admin)."""
    if current_user.role not in ("admin", "super_admin"):
        raise HTTPException(403, "Only admin or super_admin can unlock periods")

    lock = db.query(PeriodLock).filter(PeriodLock.id == lock_id).first()
    if not lock:
        raise HTTPException(404, "Lock not found")

    lock.is_locked = False
    lock.unlocked_by = current_user.username
    from datetime import datetime, timezone
    lock.unlocked_at = datetime.now(timezone.utc)
    lock.reason = req.reason or lock.reason
    db.commit()
    return {"detail": "Period unlocked"}


@router.get("/period-locks/list")
def list_period_locks(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List all period locks for a company."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    company_ids = get_company_scope_ids(db, int(company_id), active_only=False)
    locks = (
        db.query(PeriodLock)
        .filter(
            PeriodLock.company_id.in_(company_ids),
            PeriodLock.financial_basis == basis_key,
        )
        .order_by(PeriodLock.period_year.desc(), PeriodLock.period_month.desc())
        .all()
    )
    return [
        {
            "id": l.id,
            "financial_basis": l.financial_basis,
            "period_year": l.period_year,
            "period_month": l.period_month,
            "is_locked": l.is_locked,
            "locked_by": l.locked_by,
            "locked_at": str(l.locked_at) if l.locked_at else None,
            "unlocked_by": l.unlocked_by,
            "unlocked_at": str(l.unlocked_at) if l.unlocked_at else None,
            "reason": l.reason,
        }
        for l in locks
    ]

