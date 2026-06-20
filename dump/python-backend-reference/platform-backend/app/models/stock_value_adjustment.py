from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    func,
)

from app.core.database import Base


class StockValueAdjustmentAllocation(Base):
    __tablename__ = "stock_value_adjustment_allocations"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    tag_id = Column(Integer, ForeignKey("stock_value_adjustment_tags.id", ondelete="SET NULL"), nullable=True, index=True)

    source_signature_hash = Column(String(128), nullable=False, index=True)
    source_signature = Column(JSON, nullable=False)

    target_signature_hash = Column(String(128), nullable=False, index=True)
    target_signature = Column(JSON, nullable=False)

    allocation_value = Column(Numeric(18, 2), nullable=False)
    mode = Column(String(20), nullable=False, default="manual")
    is_active = Column(Boolean, nullable=False, default=True)
    notes = Column(Text, nullable=True)
    created_by = Column(String(120), nullable=True)
    updated_by = Column(String(120), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index(
            "ix_sva_company_source_target_active",
            "company_id",
            "source_signature_hash",
            "target_signature_hash",
            "is_active",
        ),
        Index(
            "ix_sva_company_mode_active_source",
            "company_id",
            "mode",
            "is_active",
            "source_signature_hash",
        ),
    )


class StockValueAdjustmentTag(Base):
    __tablename__ = "stock_value_adjustment_tags"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)

    source_signature_hash = Column(String(128), nullable=False, index=True)
    source_signature = Column(JSON, nullable=False)
    mode = Column(String(20), nullable=False, default="manual")
    is_active = Column(Boolean, nullable=False, default=True)
    notes = Column(Text, nullable=True)
    created_by = Column(String(120), nullable=True)
    updated_by = Column(String(120), nullable=True)

    last_matched_status = Column(String(30), nullable=False, default="matched")
    last_matched_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index(
            "ix_svat_company_source_active",
            "company_id",
            "source_signature_hash",
            "is_active",
        ),
        Index(
            "ix_svat_company_mode_active_source",
            "company_id",
            "mode",
            "is_active",
            "source_signature_hash",
        ),
    )
