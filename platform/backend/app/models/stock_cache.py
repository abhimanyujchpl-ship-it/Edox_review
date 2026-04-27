from sqlalchemy import Column, Integer, String, Date, DateTime, Numeric, func, ForeignKey, Index
from app.core.database import Base


class DailyStockMovement(Base):
    __tablename__ = "daily_stock_movements"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    movement_date = Column(Date, nullable=False, index=True)
    item_name = Column(String(500), nullable=False, index=True)
    godown = Column(String(255), nullable=False, index=True)
    inward_qty = Column(Numeric(18, 3), nullable=False, default=0)
    inward_value = Column(Numeric(18, 2), nullable=False, default=0)
    outward_qty = Column(Numeric(18, 3), nullable=False, default=0)
    outward_value = Column(Numeric(18, 2), nullable=False, default=0)
    net_qty = Column(Numeric(18, 3), nullable=False, default=0)
    net_value = Column(Numeric(18, 2), nullable=False, default=0)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_dsm_company_date", "company_id", "movement_date"),
        Index("ix_dsm_company_item_godown", "company_id", "item_name", "godown"),
        Index("ux_dsm_company_date_item_godown", "company_id", "movement_date", "item_name", "godown", unique=True),
    )
