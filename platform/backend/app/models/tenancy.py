from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    JSON,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.core.database import Base


class WorkspaceLicense(Base):
    __tablename__ = "workspace_licenses"

    id = Column(Integer, primary_key=True, index=True)
    license_name = Column(String(255), nullable=False, unique=True)
    owner_username = Column(String(120), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TenantGroup(Base):
    __tablename__ = "tenant_groups"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    series_code = Column(String(80), nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class EntityBranch(Base):
    __tablename__ = "entity_branches"

    id = Column(Integer, primary_key=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_name = Column(String(255), nullable=False)
    branch_code = Column(String(80), nullable=True)
    is_primary = Column(Boolean, default=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class EntityGstin(Base):
    __tablename__ = "entity_gstins"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    gstin = Column(String(20), nullable=False)
    pan = Column(String(15), nullable=False)
    state_code = Column(String(2), nullable=True)
    state_name = Column(String(100), nullable=True)
    registration_type = Column(String(50), nullable=True)
    gstn_username = Column(String(150), nullable=True)
    gstn_password_encrypted = Column(Text, nullable=True)
    book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="SET NULL"), nullable=True, index=True)
    whitebooks_base_url = Column(String(255), nullable=True)
    whitebooks_email = Column(String(255), nullable=True)
    whitebooks_gstin_override = Column(String(20), nullable=True)
    whitebooks_client_id = Column(String(255), nullable=True)
    whitebooks_client_secret_encrypted = Column(Text, nullable=True)
    whitebooks_gst_username = Column(String(150), nullable=True)
    whitebooks_ip_address = Column(String(64), nullable=True)
    whitebooks_txn_encrypted = Column(Text, nullable=True)
    whitebooks_token_status = Column(String(30), nullable=True)
    whitebooks_last_gstr2b_request_id = Column(String(120), nullable=True)
    whitebooks_last_otp_at = Column(DateTime(timezone=True), nullable=True)
    whitebooks_last_auth_at = Column(DateTime(timezone=True), nullable=True)
    whitebooks_last_gstr2b_test_at = Column(DateTime(timezone=True), nullable=True)
    e_invoice_applicable = Column(Boolean, default=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    @property
    def has_gstn_password(self) -> bool:
        return bool(self.gstn_password_encrypted)

    @property
    def has_whitebooks_client_secret(self) -> bool:
        return bool(self.whitebooks_client_secret_encrypted)

    @property
    def has_whitebooks_txn(self) -> bool:
        return bool(self.whitebooks_txn_encrypted)


class EntityBook(Base):
    __tablename__ = "entity_books"

    id = Column(Integer, primary_key=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    book_name = Column(String(255), nullable=False)
    source_type = Column(String(30), nullable=False, default="tally")
    tally_company_name = Column(String(255), nullable=True)
    tally_host = Column(String(255), default="localhost")
    tally_port = Column(Integer, default=9000)
    zoho_client_id = Column(String(255), nullable=True)
    zoho_client_secret_encrypted = Column(Text, nullable=True)
    zoho_refresh_token_encrypted = Column(Text, nullable=True)
    zoho_accounts_domain = Column(String(255), nullable=True)
    zoho_api_domain = Column(String(255), nullable=True)
    zoho_organization_id = Column(String(80), nullable=True)
    zoho_organization_name = Column(String(255), nullable=True)
    zoho_token_status = Column(String(30), nullable=True)
    zoho_last_token_verified_at = Column(DateTime(timezone=True), nullable=True)
    is_primary = Column(Boolean, default=False)
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    @property
    def has_zoho_client_secret(self) -> bool:
        return bool(self.zoho_client_secret_encrypted)

    @property
    def has_zoho_refresh_token(self) -> bool:
        return bool(self.zoho_refresh_token_encrypted)


class BranchGstinMapping(Base):
    __tablename__ = "branch_gstin_mappings"

    id = Column(Integer, primary_key=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("entity_branches.id", ondelete="CASCADE"), nullable=False, index=True)
    gstin_id = Column(Integer, ForeignKey("entity_gstins.id", ondelete="CASCADE"), nullable=False, index=True)
    effective_from = Column(Date, nullable=False, server_default=func.current_date())
    effective_to = Column(Date, nullable=True)
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BranchBookMapping(Base):
    __tablename__ = "branch_book_mappings"

    id = Column(Integer, primary_key=True, index=True)
    entity_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("entity_branches.id", ondelete="CASCADE"), nullable=False, index=True)
    book_id = Column(Integer, ForeignKey("entity_books.id", ondelete="CASCADE"), nullable=False, index=True)
    effective_from = Column(Date, nullable=False, server_default=func.current_date())
    effective_to = Column(Date, nullable=True)
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class WorkspaceUserAccess(Base):
    __tablename__ = "workspace_user_access"
    __table_args__ = (
        UniqueConstraint("user_id", "workspace_id", name="uq_workspace_user_access_user_workspace"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BusinessUserAssignment(Base):
    __tablename__ = "business_user_assignments"
    __table_args__ = (
        UniqueConstraint("admin_user_id", "assigned_email", name="uq_business_assignment_owner_email"),
    )

    id = Column(Integer, primary_key=True, index=True)
    admin_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    license_id = Column(Integer, ForeignKey("licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    assigned_email = Column(String(255), nullable=False, index=True)
    assigned_name = Column(String(255), nullable=True)
    assigned_user_id = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True, index=True)
    status = Column(String(20), nullable=False, default="pending")
    workspace_role = Column(String(40), nullable=False, default="viewer")
    module_keys = Column(JSON, nullable=False, default=list)
    module_entities = Column(JSON, nullable=False, default=dict)
    group_ids = Column(JSON, nullable=False, default=list)
    entity_ids = Column(JSON, nullable=False, default=list)
    permissions = Column(JSON, nullable=False, default=dict)
    created_by = Column(Integer, ForeignKey("global_users.id", ondelete="SET NULL"), nullable=True)
    activated_at = Column(DateTime(timezone=True), nullable=True)
    disabled_at = Column(DateTime(timezone=True), nullable=True)
    removed_at = Column(DateTime(timezone=True), nullable=True)
    last_login_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
