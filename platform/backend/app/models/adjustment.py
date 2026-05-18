"""Adjustment Entries models — non-destructive journal adjustments.

Tables:
  adjustment_entries      – Adjustment journal entries
  adjustment_lines        – Debit/credit lines per adjustment
  adjustment_logs         – Audit trail for all adjustments
"""

from sqlalchemy import (
    Column, Integer, String, Numeric, Text, Boolean,
    DateTime, Date, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class AdjustmentEntry(Base):
    """A non-destructive adjustment journal entry."""
    __tablename__ = "adjustment_entries"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    financial_basis = Column(String(40), nullable=False, default="general_mis_fin", index=True)  # ind_as_fin | as_fin | general_mis_fin
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=True, index=True)
    entry_number = Column(String(50), nullable=False)
    entry_date = Column(Date, nullable=False)
    narration = Column(Text, nullable=True)
    total_amount = Column(Numeric(18, 2), default=0)
    status = Column(String(30), default="draft")  # draft / posted / reversed
    version = Column(Integer, default=1)
    created_by = Column(String(100), nullable=True)
    approved_by = Column(String(100), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    reversed_by = Column(String(100), nullable=True)
    reversed_at = Column(DateTime(timezone=True), nullable=True)
    tags = Column(JSON, nullable=True)  # e.g. ["year-end", "audit"]
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_adj_company_date", "company_id", "entry_date"),
        Index("ix_adj_company_basis_date", "company_id", "financial_basis", "entry_date"),
    )


class AdjustmentLine(Base):
    """Individual debit/credit line within an adjustment entry."""
    __tablename__ = "adjustment_lines"

    id = Column(Integer, primary_key=True, index=True)
    adjustment_id = Column(Integer, ForeignKey("adjustment_entries.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_name = Column(String(500), nullable=False)
    ledger_id = Column(Integer, ForeignKey("ledger_master.id", ondelete="SET NULL"), nullable=True)
    amount = Column(Numeric(18, 2), nullable=False)
    is_debit = Column(Boolean, nullable=False)
    narration = Column(Text, nullable=True)
    cost_centre = Column(String(255), nullable=True)


class AdjustmentLog(Base):
    """Audit trail for adjustment changes."""
    __tablename__ = "adjustment_logs"

    id = Column(Integer, primary_key=True, index=True)
    adjustment_id = Column(Integer, ForeignKey("adjustment_entries.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(50), nullable=False)  # created / updated / posted / reversed / approved
    performed_by = Column(String(100), nullable=True)
    old_data = Column(JSON, nullable=True)
    new_data = Column(JSON, nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
