"""Document Management System models.

Tables:
  documents              – Central document repository
"""

import os
from sqlalchemy import (
    Column, Integer, String, Text, Boolean,
    DateTime, ForeignKey, JSON, func, Index,
)
from app.core.database import Base


class Document(Base):
    """A document attached at voucher/ledger/note level."""
    __tablename__ = "documents"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    # Polymorphic linking
    entity_type = Column(String(50), nullable=False)  # voucher / ledger / note / adjustment / general
    entity_id = Column(Integer, nullable=True)  # ID of the linked entity
    # Document metadata
    title = Column(String(500), nullable=False)
    description = Column(Text, nullable=True)
    file_name = Column(String(500), nullable=False)
    file_type = Column(String(50), nullable=True)  # pdf / xlsx / docx / jpg / png
    file_size = Column(Integer, nullable=True)  # bytes
    mime_type = Column(String(100), nullable=True)
    # Storage
    storage_path = Column(String(1000), nullable=False)  # relative path for file storage
    # Categorization
    category = Column(String(100), nullable=True)  # invoice / agreement / supporting / other
    tags = Column(JSON, nullable=True)
    # Metadata
    uploaded_by = Column(String(100), nullable=True)
    workflow_status = Column(String(40), nullable=False, default="draft")  # draft/submitted_for_review/rejected/reviewed/verified/locked
    submitted_at = Column(DateTime(timezone=True), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    reviewed_by = Column(String(120), nullable=True)
    review_comments = Column(Text, nullable=True)
    locked_at = Column(DateTime(timezone=True), nullable=True)
    locked_by = Column(String(120), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_doc_company_entity", "company_id", "entity_type", "entity_id"),
        Index("ix_doc_category", "company_id", "category"),
    )
