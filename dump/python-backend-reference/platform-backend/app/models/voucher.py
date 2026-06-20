from sqlalchemy import (Column, Integer, String, Boolean, DateTime, Text,
                        Numeric, JSON, Date, func, ForeignKey, Index)
from app.core.database import Base


class VoucherHeader(Base):
    __tablename__ = "voucher_header"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("tenant_groups.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    branch_id = Column(Integer, ForeignKey("entity_branches.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_gstin_id = Column(Integer, ForeignKey("entity_gstins.id", ondelete="SET NULL"), nullable=True, index=True)
    entity_book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    branch_assignment_method = Column(String(50), nullable=True)
    branch_assignment_confidence = Column(Integer, nullable=True)
    tally_guid = Column(String(255), nullable=True, index=True)
    voucher_number = Column(String(255), nullable=True, index=True)
    voucher_type = Column(String(255), nullable=False, index=True)
    voucher_date = Column(Date, nullable=False, index=True)
    effective_date = Column(Date, nullable=True)
    party_name = Column(String(500), nullable=True, index=True)
    party_gstin = Column(String(20), nullable=True)
    place_of_supply = Column(String(100), nullable=True)
    reference_number = Column(String(255), nullable=True)
    reference_date = Column(Date, nullable=True)
    narration = Column(Text, nullable=True)
    amount = Column(Numeric(18, 2), nullable=True)
    is_cancelled = Column(Boolean, default=False)
    is_optional = Column(Boolean, default=False)

    # e-Invoice fields
    irn = Column(String(100), nullable=True)
    irn_ack_number = Column(String(100), nullable=True)
    irn_ack_date = Column(DateTime(timezone=True), nullable=True)

    # e-Way Bill fields
    eway_bill_number = Column(String(50), nullable=True)
    eway_bill_date = Column(DateTime(timezone=True), nullable=True)
    eway_bill_valid_upto = Column(DateTime(timezone=True), nullable=True)

    # Transport details
    vehicle_number = Column(String(50), nullable=True)
    transport_mode = Column(String(50), nullable=True)
    transporter_name = Column(String(255), nullable=True)
    transporter_id = Column(String(50), nullable=True)
    distance_km = Column(Integer, nullable=True)

    # Bill-to / Ship-to
    bill_to_name = Column(String(500), nullable=True)
    bill_to_address = Column(Text, nullable=True)
    ship_to_name = Column(String(500), nullable=True)
    ship_to_address = Column(Text, nullable=True)

    # Audit
    entered_by = Column(String(255), nullable=True)
    altered_by = Column(String(255), nullable=True)

    extra = Column(JSON, nullable=True)
    raw_xml_id = Column(Integer, ForeignKey("raw_xml_store.id", ondelete="SET NULL"), nullable=True)
    sync_run_id = Column(Integer, ForeignKey("sync_runs.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_voucher_company_date", "company_id", "voucher_date"),
        Index("ix_voucher_company_type", "company_id", "voucher_type"),
    )


class VoucherLedgerLine(Base):
    __tablename__ = "voucher_ledger_lines"

    id = Column(Integer, primary_key=True, index=True)
    voucher_id = Column(Integer, ForeignKey("voucher_header.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_name = Column(String(500), nullable=False)
    amount = Column(Numeric(18, 2), nullable=False)
    is_debit = Column(Boolean, default=True)
    cost_centre = Column(String(255), nullable=True)
    cost_centre_status = Column(String(32), nullable=True, index=True)
    cost_centre_allocated_amount = Column(Numeric(18, 2), nullable=True)
    cost_centre_allocation_gap = Column(Numeric(18, 2), nullable=True)
    cost_centre_extraction_version = Column(String(32), nullable=True)
    cost_centre_source_hash = Column(String(64), nullable=True)
    bill_allocations = Column(JSON, nullable=True)
    bank_allocation = Column(JSON, nullable=True)
    extra = Column(JSON, nullable=True)


class VoucherInventoryLine(Base):
    __tablename__ = "voucher_inventory_lines"

    id = Column(Integer, primary_key=True, index=True)
    voucher_id = Column(Integer, ForeignKey("voucher_header.id", ondelete="CASCADE"), nullable=False, index=True)
    item_name = Column(String(500), nullable=False)
    quantity = Column(Numeric(18, 3), nullable=True)
    rate = Column(Numeric(18, 4), nullable=True)
    amount = Column(Numeric(18, 2), nullable=True)
    unit = Column(String(50), nullable=True)
    hsn_code = Column(String(20), nullable=True)
    sac_code = Column(String(20), nullable=True)
    discount = Column(Numeric(18, 2), nullable=True)
    godown = Column(String(255), nullable=True)
    batch_name = Column(String(255), nullable=True)
    tracking_number = Column(String(255), nullable=True)
    extra = Column(JSON, nullable=True)

    __table_args__ = (
        Index("ix_vinv_voucher_item_godown", "voucher_id", "item_name", "godown"),
        Index("ix_vinv_item_godown", "item_name", "godown"),
    )


class VoucherTaxLine(Base):
    __tablename__ = "voucher_tax_lines"

    id = Column(Integer, primary_key=True, index=True)
    voucher_id = Column(Integer, ForeignKey("voucher_header.id", ondelete="CASCADE"), nullable=False, index=True)
    tax_type = Column(String(50), nullable=False)  # CGST, SGST, IGST, CESS
    tax_rate = Column(Numeric(5, 2), nullable=True)
    taxable_amount = Column(Numeric(18, 2), nullable=True)
    tax_amount = Column(Numeric(18, 2), nullable=True)
    ledger_name = Column(String(500), nullable=True)
    extra = Column(JSON, nullable=True)


class VoucherCostAllocation(Base):
    __tablename__ = "voucher_cost_allocations"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    voucher_id = Column(Integer, ForeignKey("voucher_header.id", ondelete="CASCADE"), nullable=False, index=True)
    voucher_ledger_line_id = Column(Integer, ForeignKey("voucher_ledger_lines.id", ondelete="CASCADE"), nullable=True, index=True)
    ledger_name = Column(String(500), nullable=True)
    cost_centre_name = Column(String(500), nullable=False, index=True)
    category_name = Column(String(255), nullable=True)
    amount = Column(Numeric(18, 2), nullable=False)
    is_debit = Column(Boolean, default=True)
    source_path = Column(String(100), nullable=True)
    source_line_index = Column(Integer, nullable=True)
    extraction_version = Column(String(32), nullable=True)
    source_hash = Column(String(64), nullable=True)
    extra = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_cost_alloc_company_voucher", "company_id", "voucher_id"),
        Index("ix_cost_alloc_company_cost_centre", "company_id", "cost_centre_name"),
    )
