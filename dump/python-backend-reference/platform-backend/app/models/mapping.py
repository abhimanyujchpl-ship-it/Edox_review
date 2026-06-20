"""Dynamic Mapping Engine models.

Tables:
  mapping_templates      – Reusable mapping template definitions
  mapping_rules          – Individual mapping rules within a template
"""

from sqlalchemy import (
    Column, Integer, String, Text, Boolean,
    DateTime, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class MappingTemplate(Base):
    """A reusable mapping template for ledger → financial statement mapping."""
    __tablename__ = "mapping_templates"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    standard = Column(String(30), default="ind_as")  # as / ind_as / custom
    is_system = Column(Boolean, default=False)  # system-provided vs user-created
    is_active = Column(Boolean, default=True)
    industry = Column(String(100), nullable=True)  # future: industry presets
    created_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class MappingRule(Base):
    """Individual mapping rule within a template.

    Supports: one-to-one, many-to-one, split mapping, rule-based patterns.
    """
    __tablename__ = "mapping_rules"

    id = Column(Integer, primary_key=True, index=True)
    template_id = Column(Integer, ForeignKey("mapping_templates.id", ondelete="CASCADE"), nullable=False, index=True)
    # Source: what to match
    source_type = Column(String(30), nullable=False)  # ledger_name / group_name / primary_group / pattern
    source_value = Column(String(500), nullable=False)
    source_pattern = Column(String(500), nullable=True)  # regex pattern for rule-based matching
    # Target: where to map
    target_statement = Column(String(30), nullable=False)  # balance_sheet / profit_loss / cash_flow
    target_note_ref = Column(String(10), nullable=False)
    target_label = Column(String(500), nullable=True)
    # Split mapping
    split_percentage = Column(Integer, nullable=True)  # for split mapping (0-100)
    split_target_note_ref = Column(String(10), nullable=True)
    # Sign control
    sign = Column(Integer, default=1)  # 1 = debit-nature, -1 = credit-nature
    # Priority
    priority = Column(Integer, default=100)  # lower = higher priority
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)

    __table_args__ = (
        Index("ix_mr_template_source", "template_id", "source_type", "source_value"),
    )
