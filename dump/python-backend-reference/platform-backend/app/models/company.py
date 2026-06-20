from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, JSON, ForeignKey, func
from app.core.database import Base


class Company(Base):
    __tablename__ = "companies"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="RESTRICT"), nullable=True, index=True)
    group_id = Column(Integer, ForeignKey("tenant_groups.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_code = Column(String(80), nullable=True)
    has_multiple_branches = Column(Boolean, default=False)
    display_name = Column(String(255), nullable=False)
    tally_company_name = Column(String(255), nullable=False)
    tally_host = Column(String(255), default="localhost")
    tally_port = Column(Integer, default=9000)
    is_active = Column(Boolean, default=True)
    sync_frequency_minutes = Column(Integer, default=30)
    sync_from_date = Column(String(10), nullable=True)  # YYYY-MM-DD
    default_timezone = Column(String(50), default="Asia/Kolkata")
    voucher_types_include = Column(JSON, nullable=True)
    voucher_types_exclude = Column(JSON, nullable=True)
    voucher_type_category_map = Column(JSON, nullable=True)
    ledger_tax_tag_map = Column(JSON, nullable=True)
    raw_xml_retention_days = Column(Integer, default=90)
    enable_einvoice = Column(Boolean, default=True)
    enable_ewaybill = Column(Boolean, default=True)
    enable_stock = Column(Boolean, default=True)
    enable_cost_centre_extraction = Column(Boolean, default=False)
    pan = Column(String(15), nullable=True)
    gstin = Column(String(20), nullable=True)
    branch_name = Column(String(255), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
