from sqlalchemy import (Column, Integer, String, Boolean, DateTime, Text,
                        Numeric, JSON, func, ForeignKey, Date, Index)
from app.core.database import Base


class LedgerMaster(Base):
    __tablename__ = "ledger_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    tally_guid = Column(String(255), nullable=True, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    primary_group = Column(String(255), nullable=True)
    is_revenue = Column(Boolean, default=False)
    opening_balance = Column(Numeric(18, 2), default=0)
    closing_balance = Column(Numeric(18, 2), default=0)
    gstin = Column(String(20), nullable=True)
    address = Column(Text, nullable=True)
    state = Column(String(100), nullable=True)
    pincode = Column(String(32), nullable=True)
    pan = Column(String(15), nullable=True)
    contact = Column(String(255), nullable=True)
    email = Column(String(255), nullable=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (Index("ix_ledger_company_name", "company_id", "name"),)


class StockItemMaster(Base):
    __tablename__ = "stock_item_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    tally_guid = Column(String(255), nullable=True, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    category = Column(String(255), nullable=True)
    base_unit = Column(String(50), nullable=True)
    hsn_code = Column(String(20), nullable=True)
    sac_code = Column(String(20), nullable=True)
    gst_rate = Column(Numeric(5, 2), nullable=True)
    opening_balance_qty = Column(Numeric(18, 3), default=0)
    opening_balance_value = Column(Numeric(18, 2), default=0)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (Index("ix_stock_company_name", "company_id", "name"),)


class GroupMaster(Base):
    __tablename__ = "group_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    primary_group = Column(String(255), nullable=True)
    is_revenue = Column(Boolean, default=False)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_group_company_name", "company_id", "name"),)


class VoucherTypeMaster(Base):
    __tablename__ = "voucher_type_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    parent = Column(String(255), nullable=True)
    numbering_method = Column(String(100), nullable=True)
    is_active = Column(Boolean, default=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_voucher_type_company_name", "company_id", "name"),)


class GodownMaster(Base):
    __tablename__ = "godown_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    address = Column(Text, nullable=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_godown_company_name", "company_id", "name"),)


class CostCentreMaster(Base):
    __tablename__ = "cost_centre_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    category = Column(String(255), nullable=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_cost_centre_company_name", "company_id", "name"),)


class CostCategoryMaster(Base):
    __tablename__ = "cost_category_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_cost_category_company_name", "company_id", "name"),)


class UnitMaster(Base):
    __tablename__ = "unit_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    symbol = Column(String(50), nullable=False)
    formal_name = Column(String(255), nullable=True)
    is_simple_unit = Column(Boolean, default=True)
    extra = Column(JSON, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_unit_company_symbol", "company_id", "symbol"),)
