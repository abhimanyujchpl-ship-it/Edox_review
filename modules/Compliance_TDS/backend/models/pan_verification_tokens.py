from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class PanVerificationTokenRecord(Base):
    __tablename__ = "compliance_tds_pan_verification_tokens"
    __table_args__ = (
        UniqueConstraint("entity_id", "token_number", name="uq_pan_verification_token_entity_token"),
        Index("ix_pan_verification_token_entity_status", "entity_id", "status"),
        Index("ix_pan_verification_token_entity_last_updated", "entity_id", "last_updated_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    entity_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    token_number: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    submitted_at: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    available_at: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    can_download: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    context: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)
    last_updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
