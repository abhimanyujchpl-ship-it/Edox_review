from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint, func

from app.core.database import Base


class KycRegistration(Base):
    __tablename__ = "kyc_registrations"
    __table_args__ = (
        Index("ix_kyc_registrations_entity_type", "entity_id", "registration_type"),
        UniqueConstraint(
            "entity_id",
            "registration_type",
            "registration_number",
            name="uq_kyc_registration_entity_type_number",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    registration_type = Column(String(60), nullable=False, index=True)
    display_name = Column(String(255), nullable=True)
    registration_number = Column(String(120), nullable=True)
    issuing_authority = Column(String(255), nullable=True)
    login_id = Column(String(255), nullable=True)
    effective_date = Column(Date, nullable=True)
    expiry_date = Column(Date, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    remarks = Column(Text, nullable=True)
    attachments = Column(JSON, nullable=False, default=list)
    extra_details = Column(JSON, nullable=False, default=dict)
    source = Column(String(40), nullable=False, default="manual")
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class KycParty(Base):
    __tablename__ = "kyc_parties"
    __table_args__ = (
        Index("ix_kyc_parties_entity_type_status", "entity_id", "party_type", "is_active"),
        Index("ix_kyc_parties_entity_gstin", "entity_id", "gstin"),
        Index("ix_kyc_parties_entity_pan", "entity_id", "pan"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    party_type = Column(String(20), nullable=False, index=True)
    legal_name = Column(String(255), nullable=False)
    trade_name = Column(String(255), nullable=True)
    gstin = Column(String(20), nullable=True, index=True)
    pan = Column(String(15), nullable=True, index=True)
    tan = Column(String(15), nullable=True)
    state = Column(String(100), nullable=True)
    address = Column(Text, nullable=True)
    email = Column(String(255), nullable=True)
    mobile = Column(String(40), nullable=True)
    contact_person = Column(String(255), nullable=True)
    is_non_party = Column(Boolean, nullable=False, default=False)
    is_non_gst = Column(Boolean, nullable=False, default=False)
    msme_status = Column(String(80), nullable=True)
    tds_applicable = Column(Boolean, nullable=False, default=False)
    gst_status = Column(String(80), nullable=True)
    bank_name = Column(String(255), nullable=True)
    bank_account_number = Column(String(80), nullable=True)
    bank_ifsc = Column(String(20), nullable=True)
    payment_terms = Column(String(120), nullable=True)
    credit_terms = Column(String(120), nullable=True)
    source = Column(String(60), nullable=False, default="manual")
    source_reference = Column(String(255), nullable=True)
    last_transaction_date = Column(Date, nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    remarks = Column(Text, nullable=True)
    attachments = Column(JSON, nullable=False, default=list)
    extra_details = Column(JSON, nullable=False, default=dict)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class KycContact(Base):
    __tablename__ = "kyc_contacts"
    __table_args__ = (
        Index("ix_kyc_contacts_entity_type", "entity_id", "contact_type"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_type = Column(String(40), nullable=False, index=True)
    linked_party_id = Column(Integer, ForeignKey("kyc_parties.id", ondelete="SET NULL"), nullable=True, index=True)
    linked_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    designation = Column(String(255), nullable=True)
    department = Column(String(255), nullable=True)
    mobile = Column(String(40), nullable=True)
    email = Column(String(255), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    remarks = Column(Text, nullable=True)
    extra_details = Column(JSON, nullable=False, default=dict)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
