"""Financial statement models — Companies Act 2013, Schedule III format.

Tables:
  financial_periods      – FY period definitions per company
  financial_line_items   – Editable line items (BS, PL, CF sections)
  financial_notes        – Notes to accounts (free-form / structured)
  financial_annexures    – Annexure documents (ledger-wise breakdowns)
"""

from sqlalchemy import (
    Column, Integer, String, Numeric, Text, Boolean,
    DateTime, Date, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class FinancialPeriod(Base):
    """A financial year / period for which statements are prepared."""
    __tablename__ = "financial_periods"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    financial_basis = Column(String(40), nullable=False, default="general_mis_fin", index=True)  # ind_as_fin | as_fin | general_mis_fin
    name = Column(String(100), nullable=False)              # e.g. "FY 2024-25"
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    previous_period_id = Column(
        Integer,
        ForeignKey("financial_periods.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    previous_start_date = Column(Date, nullable=True)
    previous_end_date = Column(Date, nullable=True)
    is_audited = Column(Boolean, default=False)
    status = Column(String(30), default="draft")            # draft / in_review / approved / locked
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_fp_company_dates", "company_id", "start_date", "end_date"),
        Index("ix_fp_company_basis_dates", "company_id", "financial_basis", "start_date", "end_date"),
    )


class FinancialLineItem(Base):
    """A single line in Balance Sheet / P&L / Cash Flow.

    `statement` is one of: balance_sheet, profit_loss, cash_flow
    `section`   mirrors Schedule III grouping (e.g. "equity", "non_current_assets", ...)
    `parent_id` enables sub-grouping / indentation.
    Values are stored for current period & previous period for comparative display.
    """
    __tablename__ = "financial_line_items"

    id = Column(Integer, primary_key=True, index=True)
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    statement = Column(String(30), nullable=False, index=True)  # balance_sheet | profit_loss | cash_flow
    section = Column(String(80), nullable=False)                # Schedule III section key
    parent_id = Column(Integer, ForeignKey("financial_line_items.id", ondelete="SET NULL"), nullable=True)
    label = Column(String(500), nullable=False)
    note_ref = Column(String(10), nullable=True)                # e.g. "1", "2a" — links to notes
    current_amount = Column(Numeric(18, 2), default=0)
    previous_amount = Column(Numeric(18, 2), default=0)
    is_total = Column(Boolean, default=False)                   # render bold / underlined
    is_heading = Column(Boolean, default=False)                 # section heading
    display_order = Column(Integer, default=0)
    is_editable = Column(Boolean, default=True)                 # lock system-generated rows
    extra = Column(JSON, nullable=True)

    __table_args__ = (
        Index("ix_fli_period_stmt", "period_id", "statement"),
    )


class FinancialNote(Base):
    """Notes to accounts — each note can be free-form text or a structured table.

    `note_number` matches the note_ref in line items (e.g. "1", "2", "3a").
    `content_type` is "text" for narrative or "table" for structured rows stored in `table_data` JSON.

    Extended table_data row format (backward-compatible):
      Regular row (old): {"label": str, "current": float, "previous": float}
      Sectioned row:     {"type": "row"|"section_header"|"subtotal"|"total",
                          "label": str, "current": float, "previous": float, "group"?: str}
    """
    __tablename__ = "financial_notes"

    id = Column(Integer, primary_key=True, index=True)
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    note_number = Column(String(10), nullable=False)
    title = Column(String(500), nullable=False)
    content_type = Column(String(20), default="text")       # text | table
    text_content = Column(Text, nullable=True)               # rich-text / markdown
    table_data = Column(JSON, nullable=True)                 # [{type?, label, current, previous, group?}, ...]
    display_order = Column(Integer, default=0)
    # Enhanced fields — added via schema_patch migration
    note_type = Column(String(50), nullable=True)            # share_capital | borrowings | ppe | ...
    statement_balance = Column(Numeric(18, 2), nullable=True) # cached from FinancialLineItem for this note_ref
    is_auto_populated = Column(Boolean, default=False)        # True after compute_financials enrichment
    extra = Column(JSON, nullable=True)                       # V2 metadata: note_type, table_format, etc.
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_fn_period_num", "period_id", "note_number"),
    )


class FinancialAnnexure(Base):
    """Ledger-wise / account-wise annexure breakdowns.

    Used for detailed schedules referenced from notes — e.g.
    "Property, Plant & Equipment" annexure with asset-wise details.
    """
    __tablename__ = "financial_annexures"

    id = Column(Integer, primary_key=True, index=True)
    period_id = Column(Integer, ForeignKey("financial_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    note_id = Column(Integer, ForeignKey("financial_notes.id", ondelete="SET NULL"), nullable=True)
    title = Column(String(500), nullable=False)
    columns = Column(JSON, nullable=True)                    # column definitions [{key, label, type}, ...]
    rows = Column(JSON, nullable=True)                       # row data [{col_key: value, ...}, ...]
    display_order = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
