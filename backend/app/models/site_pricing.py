from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)

from ..database import Base


class SiteVehiclePrice(Base):
    """Current ticket price for one vehicle type at one site, synced from the PMS public-info API."""

    __tablename__ = "site_vehicle_prices"
    __table_args__ = (
        UniqueConstraint("site_id", "vehicle_type_id", name="uq_site_vehicle_price"),
    )

    id = Column(Integer, primary_key=True, index=True)
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False, index=True)
    vehicle_type_id = Column(Integer, nullable=False)  # PMS vehicleTypeId
    vehicle_type_name = Column(String(50), nullable=False, index=True)  # normalized lowercase, e.g. "car"
    amount = Column(Float, nullable=False)
    currency = Column(String(10), default="PKR")
    is_active = Column(Boolean, default=True, nullable=False)  # False when the API stops listing this type
    source = Column(String(50), default="pms_public_info")
    last_synced_at = Column(DateTime, default=datetime.utcnow)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SitePriceLog(Base):
    """Append-only history of every price change applied to site_vehicle_prices."""

    __tablename__ = "site_price_logs"

    id = Column(Integer, primary_key=True, index=True)
    sync_run_id = Column(String(40), nullable=True, index=True)  # groups the changes of one sync run
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False, index=True)
    vehicle_type_id = Column(Integer, nullable=False)
    vehicle_type_name = Column(String(50), nullable=False)
    change_type = Column(String(20), nullable=False, index=True)  # CREATED, UPDATED, REMOVED, REACTIVATED
    old_amount = Column(Float, nullable=True)
    new_amount = Column(Float, nullable=True)
    source = Column(String(50), default="pms_public_info")
    changed_at = Column(DateTime, default=datetime.utcnow, index=True)
