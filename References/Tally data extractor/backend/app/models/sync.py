from sqlalchemy import Column, Integer, String, DateTime, Text, BigInteger, func, ForeignKey
from app.core.database import Base


class SyncRun(Base):
    __tablename__ = "sync_runs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    sync_type = Column(String(50), nullable=False)  # initial, incremental, manual, repair
    module = Column(String(100), nullable=True)  # masters, vouchers, etc.
    status = Column(String(30), nullable=False, default="running")  # running, success, partial, failed
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    finished_at = Column(DateTime(timezone=True), nullable=True)
    records_processed = Column(Integer, default=0)
    records_failed = Column(Integer, default=0)
    total_records = Column(Integer, default=0)
    error_summary = Column(Text, nullable=True)
    triggered_by = Column(String(100), nullable=True)
    date_from = Column(String(10), nullable=True)
    date_to = Column(String(10), nullable=True)
