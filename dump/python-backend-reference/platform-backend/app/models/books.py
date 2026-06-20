from sqlalchemy import Column, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, func

from app.core.database import Base


class BooksSalesInvoice(Base):
    __tablename__ = "books_sales_invoices"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    invoice_number = Column(String(120), nullable=False, index=True)
    invoice_date = Column(Date, nullable=False, index=True)
    customer_name = Column(String(255), nullable=False, index=True)
    customer_gstin = Column(String(20), nullable=True, index=True)
    customer_address = Column(Text, nullable=True)
    description = Column(Text, nullable=True)
    taxable_value = Column(Numeric(18, 2), nullable=False, default=0)
    gst_rate = Column(String(40), nullable=True)
    cgst = Column(Numeric(18, 2), nullable=False, default=0)
    sgst = Column(Numeric(18, 2), nullable=False, default=0)
    igst = Column(Numeric(18, 2), nullable=False, default=0)
    total_invoice_value = Column(Numeric(18, 2), nullable=False, default=0)
    payment_status = Column(String(30), nullable=False, default="Draft", index=True)
    remarks = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_books_sales_invoices_scope_date", "workspace_id", "company_id", "entity_book_id", "invoice_date"),
        Index("ix_books_sales_invoices_scope_number", "workspace_id", "company_id", "entity_book_id", "invoice_number"),
    )


class BooksCreditNote(Base):
    __tablename__ = "books_credit_notes"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    credit_note_number = Column(String(120), nullable=False, index=True)
    credit_note_date = Column(Date, nullable=False, index=True)
    original_invoice_number = Column(String(120), nullable=False, index=True)
    customer_name = Column(String(255), nullable=False, index=True)
    reason = Column(Text, nullable=True)
    taxable_value_reduction = Column(Numeric(18, 2), nullable=False, default=0)
    gst_reduction = Column(Numeric(18, 2), nullable=False, default=0)
    total_credit_note_value = Column(Numeric(18, 2), nullable=False, default=0)
    created_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_books_credit_notes_scope_date", "workspace_id", "company_id", "entity_book_id", "credit_note_date"),
        Index("ix_books_credit_notes_scope_number", "workspace_id", "company_id", "entity_book_id", "credit_note_number"),
    )
