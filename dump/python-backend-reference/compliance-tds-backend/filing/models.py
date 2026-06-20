from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Index, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class FilingAuditMixin:
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    filing_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    record_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class TdsFilingSetup(Base):
    __tablename__ = "tds_filing_setups"
    __table_args__ = (
        UniqueConstraint("company_id", "filing_id", name="uq_tds_filing_setups_company_filing"),
        Index("ix_tds_filing_setups_company_form_q", "company_id", "form_type", "quarter"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    financial_year: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    quarter: Mapped[str] = mapped_column(String(8), nullable=False, index=True)
    form_type: Mapped[str] = mapped_column(String(8), nullable=False, index=True)
    return_type: Mapped[str] = mapped_column(String(24), nullable=False, default="Original")
    filing_status: Mapped[str] = mapped_column(String(40), nullable=False, default="Draft", index=True)
    token_number: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    previous_token_number: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    correction_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class TdsDeductor(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_deductors"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_deductors_key"),)


class TdsEmployee(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_employees"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_employees_key"),)


class TdsSalaryDetail(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_salary_details"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_salary_details_key"),)


class TdsInvestmentDeclaration(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_investment_declarations"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_investment_declarations_key"),)


class TdsTaxComputation(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_tax_computations"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_tax_computations_key"),)


class TdsVendor(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_vendors"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_vendors_key"),)


class TdsDeducteeTransaction(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_deductee_transactions"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_deductee_transactions_key"),)


class TdsChallan(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_challans"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_challans_key"),)


class TdsChallanAllocation(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_challan_allocations"
    __table_args__ = (UniqueConstraint("company_id", "filing_id", "record_key", name="uq_tds_challan_allocations_key"),)


class TdsLowerDeductionCertificate(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_lower_deduction_certificates"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "filing_id",
            "record_key",
            name="uq_tds_lower_deduction_certificates_key",
        ),
    )


class TdsValidationError(Base):
    __tablename__ = "tds_filing_validation_errors"
    __table_args__ = (Index("ix_tds_validation_errors_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    row_key: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    field_name: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    error_code: Mapped[str] = mapped_column(String(64), nullable=False, default="VALIDATION")
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default="error")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    resolved: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class TdsReturnFile(Base):
    __tablename__ = "tds_filing_return_files"
    __table_args__ = (
        Index("ix_tds_return_files_company_filing", "company_id", "filing_id"),
        UniqueConstraint("company_id", "filing_id", "version_no", name="uq_tds_return_files_version"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    form_type: Mapped[str] = mapped_column(String(8), nullable=False)
    return_kind: Mapped[str] = mapped_column(String(24), nullable=False, default="Original")
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_ext: Mapped[str] = mapped_column(String(16), nullable=False, default="txt")
    content_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    generated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    generated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsFvuFile(Base):
    __tablename__ = "tds_filing_fvu_files"
    __table_args__ = (
        Index("ix_tds_fvu_files_company_filing", "company_id", "filing_id"),
        UniqueConstraint("company_id", "filing_id", "version_no", name="uq_tds_fvu_files_version"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="generated")
    content_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    generated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    generated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsFvuErrorReport(Base):
    __tablename__ = "tds_filing_fvu_error_reports"
    __table_args__ = (Index("ix_tds_fvu_errors_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    row_key: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    error_code: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsCorrectionReturn(Base):
    __tablename__ = "tds_filing_correction_returns"
    __table_args__ = (
        Index("ix_tds_correction_returns_company_filing", "company_id", "filing_id"),
        UniqueConstraint("company_id", "filing_id", "correction_sequence", name="uq_tds_correction_sequence"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    correction_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    correction_type: Mapped[str] = mapped_column(String(64), nullable=False)
    original_token_number: Mapped[str] = mapped_column(String(64), nullable=False)
    previous_token_number: Mapped[str] = mapped_column(String(64), nullable=False)
    correction_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="Draft")
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    updated_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class TdsConsolidatedFile(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_consolidated_files"
    __table_args__ = (Index("ix_tds_consolidated_files_company_filing", "company_id", "filing_id"),)


class TdsJustificationReport(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_justification_reports"
    __table_args__ = (Index("ix_tds_justification_reports_company_filing", "company_id", "filing_id"),)


class TdsCorrectionVersion(Base):
    __tablename__ = "tds_filing_correction_versions"
    __table_args__ = (
        UniqueConstraint("company_id", "filing_id", "correction_id", "version_no", name="uq_tds_correction_versions"),
        Index("ix_tds_correction_versions_company_filing", "company_id", "filing_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    correction_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="Draft")
    change_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsForm16Record(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_form16_records"


class TdsForm16ARecord(FilingAuditMixin, Base):
    __tablename__ = "tds_filing_form16a_records"


class TdsReportSnapshot(Base):
    __tablename__ = "tds_filing_report_snapshots"
    __table_args__ = (Index("ix_tds_report_snapshots_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    report_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    filters: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsImportHistory(Base):
    __tablename__ = "tds_filing_import_history"
    __table_args__ = (Index("ix_tds_import_history_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="previewed")
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class TdsExportHistory(Base):
    __tablename__ = "tds_filing_export_history"
    __table_args__ = (Index("ix_tds_export_history_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    format: Mapped[str] = mapped_column(String(16), nullable=False, default="xlsx")
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsFilingStatusHistory(Base):
    __tablename__ = "tds_filing_status_history"
    __table_args__ = (Index("ix_tds_filing_status_history_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    from_status: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    to_status: Mapped[str] = mapped_column(String(40), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    actor: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class TdsFilingAuditLog(Base):
    __tablename__ = "tds_filing_audit_logs"
    __table_args__ = (Index("ix_tds_filing_audit_company_filing", "company_id", "filing_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    company_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    filing_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    module: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_name: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    entity_key: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    before_values: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    after_values: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    actor: Mapped[str] = mapped_column(String(120), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


ENTITY_MODEL_MAP = {
    "deductors": TdsDeductor,
    "employees": TdsEmployee,
    "salary_details": TdsSalaryDetail,
    "investment_declarations": TdsInvestmentDeclaration,
    "tax_computations": TdsTaxComputation,
    "vendors": TdsVendor,
    "deductee_transactions": TdsDeducteeTransaction,
    "challans": TdsChallan,
    "challan_allocations": TdsChallanAllocation,
    "lower_deduction_certificates": TdsLowerDeductionCertificate,
    "consolidated_files": TdsConsolidatedFile,
    "justification_reports": TdsJustificationReport,
    "form16_records": TdsForm16Record,
    "form16a_records": TdsForm16ARecord,
}
