from sqlalchemy import Column, Integer, String, DateTime, JSON, UniqueConstraint, func

from app.core.database import Base


class SystemSetting(Base):
    __tablename__ = "system_settings"
    __table_args__ = (
        UniqueConstraint("workspace_id", "key", name="uq_system_settings_workspace_key"),
    )

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, nullable=True, index=True)
    key = Column(String(120), nullable=False, index=True)
    value_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
