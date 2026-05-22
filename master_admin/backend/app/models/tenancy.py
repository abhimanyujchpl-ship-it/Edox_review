from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint, func

from app.core.database import Base


class WorkspaceLicense(Base):
    __tablename__ = "workspace_licenses"

    id = Column(Integer, primary_key=True, index=True)
    license_name = Column(String(255), nullable=False, unique=True)
    owner_username = Column(String(120), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class WorkspaceUserAccess(Base):
    __tablename__ = "workspace_user_access"
    __table_args__ = (
        UniqueConstraint("user_id", "workspace_id", name="uq_workspace_user_access_user_workspace"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("global_users.id"), nullable=False)
    workspace_id = Column(Integer, ForeignKey("workspace_licenses.id"), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
