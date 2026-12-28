from sqlalchemy import Column, Integer, String, Float, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from datetime import datetime
from ..database import Base

class Site(Base):
    __tablename__ = "sites"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(50), unique=True, index=True, nullable=False) # e.g. SITE-KHI-01
    name = Column(String(150), nullable=False) # e.g. Dolmen Mall Central Parking
    address = Column(String(255), nullable=False)
    city = Column(String(100), default="Karachi")
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    site_manager_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    site_manager_name = Column(String(150), nullable=True)
    time_zone = Column(String(50), default="Asia/Karachi")
    operating_hours = Column(String(100), default="24/7 (Mon - Sun)")
    status = Column(String(20), default="Active") # Active, Inactive
    notes = Column(Text, nullable=True)
    total_capacity = Column(Integer, default=500)
    current_occupancy = Column(Integer, default=0)
    company_id = Column(Integer, default=7, nullable=True) # Linked to PMS company (7 = KMC Karachi)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    cameras = relationship("Camera", back_populates="site", cascade="all, delete-orphan")
    tickets = relationship("ParkingTicket", back_populates="site")
