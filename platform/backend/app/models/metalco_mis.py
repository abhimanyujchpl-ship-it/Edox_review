from sqlalchemy import (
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


class MetalcoMisLedger(Base):
    __tablename__ = "metalco_mis_ledger"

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
        UniqueConstraint("company_id", "name", name="uq_metalco_mis_ledger_company_name"),
        Index("ix_metalco_mis_ledger_company_name", "company_id", "name"),
    )


class MetalcoMisVoucherType(Base):
    __tablename__ = "metalco_mis_voucher_type"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    parent = Column(String(255), nullable=True)
    numbering_method = Column(String(100), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    source_kind = Column(String(40), nullable=False, default="connector")  # manual | connector
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_metalco_mis_vtype_company_name"),
        Index("ix_metalco_mis_vtype_company_name", "company_id", "name"),
    )


class MetalcoMisCostCentre(Base):
    __tablename__ = "metalco_mis_cost_centre"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(500), nullable=False)
    parent = Column(String(500), nullable=True)
    category = Column(String(255), nullable=True)
    source_kind = Column(String(40), nullable=False, default="connector")  # manual | connector
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_metalco_mis_cost_centre_company_name"),
        Index("ix_metalco_mis_cost_centre_company_name", "company_id", "name"),
    )


class MetalcoMisTransaction(Base):
    __tablename__ = "metalco_mis_transaction"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    source_voucher_id = Column(Integer, nullable=True, index=True)
    source_line_id = Column(Integer, nullable=True, index=True)
    voucher_date = Column(Date, nullable=False, index=True)
    voucher_ref = Column(String(255), nullable=True)
    voucher_type = Column(String(255), nullable=True)
    ledger_name = Column(String(500), nullable=False)
    ledger_group = Column(String(500), nullable=True)
    dr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    cr_amount = Column(Numeric(18, 2), nullable=False, default=0)
    party_name = Column(String(500), nullable=True)
    narration = Column(Text, nullable=True)
    cost_centre = Column(String(255), nullable=True)
    branch_name = Column(String(255), nullable=True)
    source_kind = Column(String(40), nullable=False, default="connector")  # manual | connector
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "source_voucher_id",
            "source_line_id",
            name="uq_metalco_mis_txn_company_source",
        ),
        Index("ix_metalco_mis_txn_company_date", "company_id", "voucher_date"),
        Index("ix_metalco_mis_txn_company_vtype", "company_id", "voucher_type"),
        Index("ix_metalco_mis_txn_company_ledger", "company_id", "ledger_name"),
    )


class MetalcoMisCategory(Base):
    __tablename__ = "metalco_mis_category"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_type = Column(String(40), nullable=False)  # profit_loss | balance_sheet
    main_category = Column(String(255), nullable=False)
    sub_category = Column(String(255), nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "statement_type",
            "main_category",
            "sub_category",
            name="uq_metalco_mis_category_company_stmt_main_sub",
        ),
        Index("ix_metalco_mis_category_company_stmt", "company_id", "statement_type"),
    )


class MetalcoMisStructureItem(Base):
    __tablename__ = "metalco_mis_structure_item"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    statement_type = Column(String(40), nullable=False)  # profit_loss | balance_sheet
    main_category = Column(String(255), nullable=False)
    sub_category = Column(String(255), nullable=False)
    identifier = Column(String(160), nullable=False)
    display_order = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("company_id", "identifier", name="uq_metalco_mis_structure_company_identifier"),
        Index("ix_metalco_mis_structure_company_stmt", "company_id", "statement_type"),
    )


class MetalcoMisCostCentreMapping(Base):
    __tablename__ = "metalco_mis_cost_centre_mapping"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    cost_centre_name = Column(String(500), nullable=False)
    identifier = Column(String(160), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "cost_centre_name",
            name="uq_metalco_mis_cost_centre_mapping_company_name",
        ),
        Index("ix_metalco_mis_cc_map_company_identifier", "company_id", "identifier"),
    )


class MetalcoMisVoucherTypeMapping(Base):
    __tablename__ = "metalco_mis_voucher_type_mapping"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    voucher_type_name = Column(String(255), nullable=False)
    identifier = Column(String(160), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "voucher_type_name",
            name="uq_metalco_mis_voucher_type_mapping_company_name",
        ),
        Index("ix_metalco_mis_vtype_map_company_identifier", "company_id", "identifier"),
    )


class MetalcoMisLedgerMapping(Base):
    __tablename__ = "metalco_mis_ledger_mapping"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_name = Column(String(500), nullable=False)
    identifier = Column(String(160), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "ledger_name",
            name="uq_metalco_mis_ledger_mapping_company_name",
        ),
        Index("ix_metalco_mis_ledger_map_company_identifier", "company_id", "identifier"),
    )
