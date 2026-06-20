from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.core.database import Base


class MasterAdminSession(Base):
    __tablename__ = "master_admin_sessions"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class MasterAdminOtp(Base):
    __tablename__ = "master_admin_otps"

    id = Column(Integer, primary_key=True)
    email = Column(String(255), nullable=False, index=True)
    otp_hash = Column(String(128), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    consumed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class License(Base):
    __tablename__ = "licenses"

    id = Column(Integer, primary_key=True)
    license_key = Column(String(120), nullable=False, unique=True, index=True)
    license_name = Column(String(255), nullable=True)
    plan_name = Column(String(255), nullable=True)
    plan_type = Column(String(120), nullable=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="RESTRICT"), nullable=False, index=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="RESTRICT"), nullable=False, index=True)
    owner_role = Column(String(40), nullable=False, default="business_owner")
    status = Column(String(40), nullable=False, default="active", index=True)
    max_collaborators = Column(Integer, nullable=False, default=1)
    allowed_features = Column(JSON, nullable=False, default=list)
    issued_at = Column(DateTime(timezone=True), nullable=False)
    start_date = Column(DateTime(timezone=True), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    renewal_date = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(String(255), nullable=False)
    updated_by = Column(String(255), nullable=True)
    permission_version = Column(Integer, nullable=False, default=1)
    initial_password_changed = Column(Boolean, nullable=False, default=False)
    notes = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class LicenseActivityLog(Base):
    __tablename__ = "license_activity_logs"

    id = Column(Integer, primary_key=True)
    license_id = Column(Integer, ForeignKey("licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(80), nullable=False)
    message = Column(Text, nullable=True)
    actor = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class WorkspaceUserLink(Base):
    __tablename__ = "workspace_user_links"
    __table_args__ = (UniqueConstraint("workspace_id", "user_id", name="uq_workspace_user"),)

    id = Column(Integer, primary_key=True)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(40), nullable=False, default="member")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class UserAllowedFeature(Base):
    __tablename__ = "user_allowed_features"
    __table_args__ = (UniqueConstraint("user_id", "feature_key", name="uq_user_feature"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    feature_key = Column(String(80), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class LicenseAllowedAccess(Base):
    __tablename__ = "license_allowed_access"
    __table_args__ = (UniqueConstraint("license_id", name="uq_license_allowed_access"),)

    id = Column(Integer, primary_key=True)
    license_id = Column(Integer, ForeignKey("licenses.id", ondelete="CASCADE"), nullable=False, index=True)
    allowed_access = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class UserAllowedAccess(Base):
    __tablename__ = "user_allowed_access"
    __table_args__ = (UniqueConstraint("user_id", name="uq_user_allowed_access"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("global_users.id", ondelete="CASCADE"), nullable=False, index=True)
    allowed_access = Column(JSON, nullable=False, default=dict)
    effective_access = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
