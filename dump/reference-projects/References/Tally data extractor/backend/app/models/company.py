from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, JSON, func
from app.core.database import Base


class Company(Base):
    __tablename__ = "companies"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, nullable=True, index=True)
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
    raw_xml_retention_days = Column(Integer, default=90)
    enable_einvoice = Column(Boolean, default=True)
    enable_ewaybill = Column(Boolean, default=True)
    enable_stock = Column(Boolean, default=True)
    enable_cost_centre_extraction = Column(Boolean, default=False)
    gstin = Column(String(20), nullable=True)
    branch_name = Column(String(255), nullable=True)
    reporting_entity_name = Column(String(255), nullable=True, index=True)
    branch_code = Column(String(50), nullable=True)
    is_primary_reporting_source = Column(Boolean, default=False)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
