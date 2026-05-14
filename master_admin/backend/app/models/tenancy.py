from sqlalchemy import Boolean, Column, DateTime, Integer, String, func

from app.core.database import Base


class WorkspaceLicense(Base):
    __tablename__ = "workspace_licenses"

    id = Column(Integer, primary_key=True, index=True)
    license_name = Column(String(255), nullable=False, unique=True)
    owner_username = Column(String(120), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
