from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.core.database import Base


class RetailMisMaster(Base):
    __tablename__ = "retail_mis_master"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    store_code = Column(String(120), nullable=False)
    store_name = Column(String(500), nullable=False)
    sqf = Column(Numeric(18, 3), nullable=True)
    investment = Column(Numeric(18, 2), nullable=True)
    type = Column(String(80), nullable=False)
    category = Column(String(120), nullable=False)
    address = Column(Text, nullable=True)
    state = Column(String(120), nullable=True)
    city = Column(String(120), nullable=True)
    open_date = Column(Date, nullable=True)
    store_status = Column(String(80), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    extra = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "store_code", name="uq_retail_mis_master_company_store_code"),
        Index("ix_retail_mis_master_company_store_name", "company_id", "store_name"),
    )


class RetailMisCostCentre(Base):
    __tablename__ = "retail_mis_cost_centre"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    dr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    cr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    net_amount = Column(Numeric(18, 2), nullable=False, default=0)
    line_count = Column(Integer, nullable=False, default=0)
    voucher_count = Column(Integer, nullable=False, default=0)
    source_kind = Column(String(40), nullable=False, default="manual")  # manual | connector
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_retail_mis_cost_centre_company_name"),
        Index("ix_retail_mis_cost_centre_company_name", "company_id", "name"),
    )


class RetailMisCostCentreMapping(Base):
    __tablename__ = "retail_mis_cost_centre_mapping"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    cost_centre_name = Column(String(500), nullable=False)
    mode = Column(String(40), nullable=False, default="master")  # master | allocable
    master_id = Column(Integer, ForeignKey("retail_mis_master.id", ondelete="SET NULL"), nullable=True, index=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "cost_centre_name", name="uq_retail_mis_mapping_company_cost_centre"),
        Index("ix_retail_mis_mapping_company_name", "company_id", "cost_centre_name"),
    )


class RetailMisConnectorSnapshot(Base):
    __tablename__ = "retail_mis_connector_snapshot"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    dr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    cr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    net_amount = Column(Numeric(18, 2), nullable=False, default=0)
    line_count = Column(Integer, nullable=False, default=0)
    voucher_count = Column(Integer, nullable=False, default=0)
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_retail_mis_snapshot_company_name"),
        Index("ix_retail_mis_snapshot_company_name", "company_id", "name"),
    )


class RetailMisImportAudit(Base):
    __tablename__ = "retail_mis_import_audit"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    fetched_at = Column(DateTime(timezone=True), nullable=True)
    selected_buckets = Column(JSON, nullable=True)
    excess_action = Column(String(40), nullable=True)  # remove | keep
    imported_count = Column(Integer, nullable=False, default=0)
    updated_count = Column(Integer, nullable=False, default=0)
    removed_count = Column(Integer, nullable=False, default=0)
    matched_kept_count = Column(Integer, nullable=False, default=0)
    selected_rows_count = Column(Integer, nullable=False, default=0)
    summary = Column(JSON, nullable=True)
    triggered_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    triggered_by_username = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("ix_retail_mis_import_audit_company_created", "company_id", "created_at"),
    )


class RetailMisStructureItem(Base):
    __tablename__ = "retail_mis_structure_item"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_type = Column(String(40), nullable=False)  # profit_loss | balance_sheet
    main_category = Column(String(255), nullable=False)
    sub_category = Column(String(255), nullable=True)
    sub_sub_category = Column(String(255), nullable=True)
    identifier = Column(String(160), nullable=False)
    is_calculated = Column(Boolean, nullable=False, default=False)
    expression = Column(Text, nullable=True)
    display_order = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "identifier", name="uq_retail_mis_structure_company_identifier"),
        Index("ix_retail_mis_structure_company_statement", "company_id", "statement_type"),
    )


class RetailMisStructureLibraryItem(Base):
    __tablename__ = "retail_mis_structure_library_item"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_type = Column(String(40), nullable=False)  # profit_loss | balance_sheet
    main_category = Column(String(255), nullable=False)
    sub_category = Column(String(255), nullable=True)
    sub_sub_category = Column(String(255), nullable=True)
    display_order = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_retail_mis_library_company_statement", "company_id", "statement_type"),
        Index("ix_retail_mis_library_company_active", "company_id", "is_active"),
    )


class RetailMisStructureOrderAudit(Base):
    __tablename__ = "retail_mis_structure_order_audit"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_type = Column(String(40), nullable=False)  # profit_loss | balance_sheet
    action = Column(String(60), nullable=False, default="manual_reorder")
    ordered_main_category_ids = Column(JSON, nullable=False)
    triggered_by_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    triggered_by_username = Column(String(120), nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("ix_retail_mis_order_audit_company_stmt_created", "company_id", "statement_type", "created_at"),
    )


class RetailMisLedger(Base):
    __tablename__ = "retail_mis_ledger"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    primary_group = Column(String(255), nullable=True)
    is_revenue = Column(Boolean, nullable=False, default=False)
    opening_balance = Column(Numeric(18, 2), nullable=False, default=0)
    closing_balance = Column(Numeric(18, 2), nullable=False, default=0)
    source_kind = Column(String(40), nullable=False, default="connector")  # manual | connector
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_retail_mis_ledger_company_name"),
        Index("ix_retail_mis_ledger_company_name", "company_id", "name"),
    )


class RetailMisLedgerConnectorSnapshot(Base):
    __tablename__ = "retail_mis_ledger_connector_snapshot"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    primary_group = Column(String(255), nullable=True)
    is_revenue = Column(Boolean, nullable=False, default=False)
    opening_balance = Column(Numeric(18, 2), nullable=False, default=0)
    closing_balance = Column(Numeric(18, 2), nullable=False, default=0)
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_retail_mis_ledger_snapshot_company_name"),
        Index("ix_retail_mis_ledger_snapshot_company_name", "company_id", "name"),
    )


class RetailMisLedgerMapping(Base):
    __tablename__ = "retail_mis_ledger_mapping"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_name = Column(String(500), nullable=False)
    identifier = Column(String(160), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "ledger_name", name="uq_retail_mis_ledger_mapping_company_ledger"),
        Index("ix_retail_mis_ledger_mapping_company_identifier", "company_id", "identifier"),
    )
