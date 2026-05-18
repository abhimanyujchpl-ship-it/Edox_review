"""Disclosure Checklist models — AS / Ind AS / Companies Act compliance.

Tables:
  disclosure_checklists   – Checklist definitions
  disclosure_items        – Individual checklist items with status tracking
"""

from sqlalchemy import (
    Column, Integer, String, Text, Boolean,
    DateTime, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class DisclosureChecklist(Base):
    """A disclosure checklist for a financial period."""
    __tablename__ = "disclosure_checklists"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    financial_basis = Column(String(40), nullable=False, default="general_mis_fin", index=True)  # ind_as_fin | as_fin | general_mis_fin
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    checklist_type = Column(String(50), nullable=False)  # ind_as / as / companies_act
    description = Column(Text, nullable=True)
    total_items = Column(Integer, default=0)
    completed_items = Column(Integer, default=0)
    reviewed_items = Column(Integer, default=0)
    status = Column(String(30), default="pending")  # pending / in_progress / completed / reviewed
    created_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class DisclosureItem(Base):
    """Individual disclosure checklist item."""
    __tablename__ = "disclosure_items"

    id = Column(Integer, primary_key=True, index=True)
    checklist_id = Column(Integer, ForeignKey("disclosure_checklists.id", ondelete="CASCADE"), nullable=False, index=True)
    section = Column(String(100), nullable=True)  # e.g. "Ind AS 1", "Section 129"
    reference = Column(String(100), nullable=True)  # e.g. "Para 10", "Schedule III"
    requirement = Column(Text, nullable=False)
    guidance = Column(Text, nullable=True)
    status = Column(String(30), default="pending")  # pending / completed / reviewed / not_applicable
    compliance_note = Column(Text, nullable=True)
    reviewed_by = Column(String(100), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    completed_by = Column(String(100), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    display_order = Column(Integer, default=0)
    is_mandatory = Column(Boolean, default=True)
    linked_note_id = Column(Integer, ForeignKey("financial_notes.id", ondelete="SET NULL"), nullable=True)
    extra = Column(JSON, nullable=True)

    __table_args__ = (
        Index("ix_di_checklist_section", "checklist_id", "section"),
    )
