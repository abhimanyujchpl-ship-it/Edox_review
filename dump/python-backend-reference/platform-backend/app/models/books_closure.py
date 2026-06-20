"""Books Closure models.

These tables own period-close workflow, closure-specific masters, bank
statement imports, BRS matches, evidence, and links to application-only
adjustment journals.
"""

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.core.database import Base


class BooksClosurePeriod(Base):
    __tablename__ = "books_closure_periods"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    period_year = Column(Integer, nullable=False, index=True)
    period_month = Column(Integer, nullable=False, index=True)
    period_quarter = Column(Integer, nullable=False, index=True)
    status = Column(String(40), nullable=False, default="Not Started", index=True)
    closed_by = Column(String(120), nullable=True)
    closed_at = Column(DateTime(timezone=True), nullable=True)
    reopened_by = Column(String(120), nullable=True)
    reopened_at = Column(DateTime(timezone=True), nullable=True)
    notes = Column(Text, nullable=True)
    extra = Column(JSON, nullable=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "entity_book_id",
            "period_year",
            "period_month",
            name="uq_books_closure_period_scope",
        ),
        Index("ix_bcp_company_book_period", "company_id", "entity_book_id", "period_year", "period_month"),
    )


class BooksClosureTask(Base):
    __tablename__ = "books_closure_tasks"

    id = Column(Integer, primary_key=True, index=True)
    closure_period_id = Column(Integer, ForeignKey("books_closure_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    area_key = Column(String(80), nullable=False, index=True)
    item_key = Column(String(120), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    status = Column(String(40), nullable=False, default="Not Started", index=True)
    owner = Column(String(120), nullable=True)
    due_date = Column(Date, nullable=True)
    is_required = Column(Boolean, default=True)
    is_waived = Column(Boolean, default=False)
    waived_by = Column(String(120), nullable=True)
    waived_at = Column(DateTime(timezone=True), nullable=True)
    materiality_amount = Column(Numeric(18, 2), nullable=True)
    remarks = Column(Text, nullable=True)
    source_module = Column(String(80), nullable=True)
    source_url = Column(String(500), nullable=True)
    extra = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("closure_period_id", "item_key", name="uq_books_closure_task_period_item"),
        Index("ix_bct_period_area", "closure_period_id", "area_key"),
    )


class BooksClosureMaster(Base):
    __tablename__ = "books_closure_masters"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    master_type = Column(String(80), nullable=False, index=True)
    code = Column(String(120), nullable=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    config = Column(JSON, nullable=True)
    is_active = Column(Boolean, default=True, index=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_bcm_company_type", "company_id", "master_type"),
    )


class BooksClosureBankAccount(Base):
    __tablename__ = "books_closure_bank_accounts"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    ledger_id = Column(Integer, ForeignKey("ledger_master.id", ondelete="SET NULL"), nullable=True, index=True)
    ledger_name = Column(String(500), nullable=True, index=True)
    account_name = Column(String(255), nullable=False)
    bank_name = Column(String(255), nullable=True)
    account_number = Column(String(80), nullable=True)
    ifsc = Column(String(40), nullable=True)
    branch_name = Column(String(255), nullable=True)
    account_type = Column(String(80), nullable=True)
    opening_balance = Column(Numeric(18, 2), nullable=True)
    is_active = Column(Boolean, default=True, index=True)
    notes = Column(Text, nullable=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_bcba_company_book", "company_id", "entity_book_id"),
    )


class BooksClosureBankStatement(Base):
    __tablename__ = "books_closure_bank_statements"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    bank_account_id = Column(Integer, ForeignKey("books_closure_bank_accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    closure_period_id = Column(Integer, ForeignKey("books_closure_periods.id", ondelete="SET NULL"), nullable=True, index=True)
    period_year = Column(Integer, nullable=False, index=True)
    period_month = Column(Integer, nullable=False, index=True)
    file_name = Column(String(500), nullable=False)
    file_type = Column(String(40), nullable=True)
    column_map = Column(JSON, nullable=True)
    status = Column(String(40), nullable=False, default="Uploaded", index=True)
    total_lines = Column(Integer, default=0)
    matched_lines = Column(Integer, default=0)
    unmatched_lines = Column(Integer, default=0)
    uploaded_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_bcbs_company_period", "company_id", "period_year", "period_month"),
    )


class BooksClosureBankStatementLine(Base):
    __tablename__ = "books_closure_bank_statement_lines"

    id = Column(Integer, primary_key=True, index=True)
    statement_id = Column(Integer, ForeignKey("books_closure_bank_statements.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    transaction_date = Column(Date, nullable=False, index=True)
    value_date = Column(Date, nullable=True)
    narration = Column(Text, nullable=True)
    reference = Column(String(255), nullable=True, index=True)
    cheque_number = Column(String(120), nullable=True, index=True)
    debit = Column(Numeric(18, 2), nullable=True)
    credit = Column(Numeric(18, 2), nullable=True)
    amount = Column(Numeric(18, 2), nullable=False, index=True)
    balance = Column(Numeric(18, 2), nullable=True)
    match_status = Column(String(40), nullable=False, default="Unmatched", index=True)
    matched_amount = Column(Numeric(18, 2), nullable=True)
    raw = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_bcsl_statement_status", "statement_id", "match_status"),
    )


class BooksClosureBRSMatch(Base):
    __tablename__ = "books_closure_brs_matches"

    id = Column(Integer, primary_key=True, index=True)
    statement_id = Column(Integer, ForeignKey("books_closure_bank_statements.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_line_id = Column(Integer, ForeignKey("books_closure_bank_statement_lines.id", ondelete="CASCADE"), nullable=False, index=True)
    voucher_id = Column(Integer, ForeignKey("voucher_header.id", ondelete="SET NULL"), nullable=True, index=True)
    voucher_ledger_line_id = Column(Integer, ForeignKey("voucher_ledger_lines.id", ondelete="SET NULL"), nullable=True, index=True)
    match_group_key = Column(String(80), nullable=True, index=True)
    match_type = Column(String(80), nullable=False, default="manual")
    confidence = Column(Integer, nullable=True)
    amount = Column(Numeric(18, 2), nullable=False)
    status = Column(String(40), nullable=False, default="Suggested", index=True)
    notes = Column(Text, nullable=True)
    extra = Column(JSON, nullable=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BooksClosureEvidence(Base):
    __tablename__ = "books_closure_evidence"

    id = Column(Integer, primary_key=True, index=True)
    closure_period_id = Column(Integer, ForeignKey("books_closure_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id = Column(Integer, ForeignKey("books_closure_tasks.id", ondelete="CASCADE"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    file_name = Column(String(500), nullable=True)
    file_type = Column(String(80), nullable=True)
    file_size = Column(Integer, nullable=True)
    storage_path = Column(String(1000), nullable=True)
    notes = Column(Text, nullable=True)
    uploaded_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class BooksClosureAdjustmentLink(Base):
    __tablename__ = "books_closure_adjustment_links"

    id = Column(Integer, primary_key=True, index=True)
    closure_period_id = Column(Integer, ForeignKey("books_closure_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id = Column(Integer, ForeignKey("books_closure_tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    adjustment_id = Column(Integer, ForeignKey("adjustment_entries.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    source_issue = Column(String(255), nullable=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

