from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Index, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Form3cdReport(Base):
    __tablename__ = "form_3cd_reports"
    __table_args__ = (
        UniqueConstraint("entity_id", "financial_year", "clause_no", name="uq_form_3cd_report_entity_fy_clause"),
        Index("ix_form_3cd_reports_entity_fy", "entity_id", "financial_year"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    entity_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    financial_year: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    assessment_year: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    clause_no: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="Draft", index=True)
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    finalized_by: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class Form3cdReportRow(Base):
    __tablename__ = "form_3cd_report_rows"
    __table_args__ = (
        UniqueConstraint("report_id", "subsection", "row_order", name="uq_form_3cd_report_rows_scope"),
        Index("ix_form_3cd_report_rows_report_subsection", "report_id", "subsection"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    report_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    subsection: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    row_order: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    source_type: Mapped[str] = mapped_column(String(16), nullable=False, default="AUTO")
    row_data_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    totals_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class Form3cdReportAuditLog(Base):
    __tablename__ = "form_3cd_report_audit_log"
    __table_args__ = (Index("ix_form_3cd_report_audit_report_id", "report_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    report_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    old_value_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    new_value_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    changed_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    changed_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
