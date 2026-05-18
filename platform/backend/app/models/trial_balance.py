"""Trial Balance, Versioning & Period Locking models.

Tables:
  trial_balances         – Generated trial balance snapshots
  trial_balance_lines    – Individual ledger lines in a TB
  tb_versions            – Version control (draft/reviewed/final)
  period_locks           – Period locking after finalization
"""

from sqlalchemy import (
    Column, Integer, String, Numeric, Text, Boolean,
    DateTime, Date, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class TrialBalance(Base):
    """A trial balance snapshot for a company and period."""
    __tablename__ = "trial_balances"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    financial_basis = Column(String(40), nullable=False, default="general_mis_fin", index=True)  # ind_as_fin | as_fin | general_mis_fin
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    as_on_date = Column(Date, nullable=False)
    from_date = Column(Date, nullable=False)
    to_date = Column(Date, nullable=False)
    version = Column(Integer, default=1)
    status = Column(String(30), default="draft")  # draft / reviewed / final
    total_debit = Column(Numeric(18, 2), default=0)
    total_credit = Column(Numeric(18, 2), default=0)
    difference = Column(Numeric(18, 2), default=0)
    is_balanced = Column(Boolean, default=False)
    generated_by = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_tb_company_date", "company_id", "as_on_date"),
        Index("ix_tb_company_basis_date", "company_id", "financial_basis", "as_on_date"),
    )


class TrialBalanceLine(Base):
    """Individual ledger line within a trial balance."""
    __tablename__ = "trial_balance_lines"

    id = Column(Integer, primary_key=True, index=True)
    trial_balance_id = Column(Integer, ForeignKey("trial_balances.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_name = Column(String(500), nullable=False)
    ledger_id = Column(Integer, ForeignKey("ledger_master.id", ondelete="SET NULL"), nullable=True)
    group_name = Column(String(500), nullable=True)
    primary_group = Column(String(255), nullable=True)
    opening_debit = Column(Numeric(18, 2), default=0)
    opening_credit = Column(Numeric(18, 2), default=0)
    period_debit = Column(Numeric(18, 2), default=0)
    period_credit = Column(Numeric(18, 2), default=0)
    closing_debit = Column(Numeric(18, 2), default=0)
    closing_credit = Column(Numeric(18, 2), default=0)
    note_ref = Column(String(10), nullable=True)
    display_order = Column(Integer, default=0)

    __table_args__ = (
        Index("ix_tbl_tb_ledger", "trial_balance_id", "ledger_name"),
    )


class TBVersion(Base):
    """Version history for trial balances."""
    __tablename__ = "tb_versions"

    id = Column(Integer, primary_key=True, index=True)
    trial_balance_id = Column(Integer, ForeignKey("trial_balances.id", ondelete="CASCADE"), nullable=False, index=True)
    version_number = Column(Integer, nullable=False)
    status = Column(String(30), nullable=False)  # draft / reviewed / final
    snapshot_data = Column(JSON, nullable=True)  # full line data at this version
    changed_by = Column(String(100), nullable=True)
    change_reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class PeriodLock(Base):
    """Period locking — prevents changes to a month/year after finalization."""
    __tablename__ = "period_locks"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    financial_basis = Column(String(40), nullable=False, default="general_mis_fin", index=True)  # ind_as_fin | as_fin | general_mis_fin
    period_year = Column(Integer, nullable=False)
    period_month = Column(Integer, nullable=False)  # 1-12, or 0 for full year lock
    is_locked = Column(Boolean, default=True)
    locked_by = Column(String(100), nullable=True)
    locked_at = Column(DateTime(timezone=True), server_default=func.now())
    unlocked_by = Column(String(100), nullable=True)
    unlocked_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(Text, nullable=True)

    __table_args__ = (
        Index("ix_pl_company_basis_period", "company_id", "financial_basis", "period_year", "period_month", unique=True),
    )
