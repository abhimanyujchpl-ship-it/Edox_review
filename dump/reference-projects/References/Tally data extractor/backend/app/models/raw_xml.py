from sqlalchemy import Column, Integer, String, DateTime, Text, func, ForeignKey
from app.core.database import Base


class RawXmlStore(Base):
    __tablename__ = "raw_xml_store"

    id = Column(Integer, primary_key=True, index=True)
    sync_run_id = Column(Integer, ForeignKey("sync_runs.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    request_type = Column(String(100), nullable=False)
    request_xml = Column(Text, nullable=True)
    response_xml = Column(Text, nullable=True)
    status = Column(String(30), default="stored")
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
