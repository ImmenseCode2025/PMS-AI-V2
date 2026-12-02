from sqlalchemy import Column, Integer, String, Float, DateTime, Text, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from datetime import datetime
from ..database import Base

class VehicleEvent(Base):
    __tablename__ = "vehicle_events"

    id = Column(Integer, primary_key=True, index=True)
    event_code = Column(String(50), unique=True, index=True, nullable=False) # EVT-20261026-0001
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False, index=True)
    camera_id = Column(Integer, ForeignKey("cameras.id"), nullable=False, index=True)
    config_version = Column(Integer, default=1)
    
    tracking_id = Column(Integer, nullable=False, index=True)
    vehicle_class = Column(String(50), default="car") # car, motorcycle, bus, truck, van
    direction = Column(String(30), default="Forward") # Forward, Backward, Left, Right
    
    region_id = Column(String(50), nullable=True) # e.g. reg_entry_gate
    rule_id = Column(String(50), nullable=True)   # e.g. R001
    
    confidence = Column(Float, default=0.92)
    speed_estimate_kmh = Column(Float, nullable=True)
    license_plate = Column(String(30), nullable=True) # Detected via ANPR/LPR where available
    
    snapshot_url = Column(String(255), nullable=True) # Snapshot image path/URL
    clip_url = Column(String(255), nullable=True)     # Short video evidence clip
    
    timestamp = Column(DateTime, default=datetime.utcnow, index=True)
    
    # Review & Manual Auditing (Section 9)
    review_status = Column(String(50), default="Unreviewed") # Unreviewed, Reviewed, Incorrect Classification, Requires Investigation
    review_notes = Column(Text, nullable=True)
    reviewed_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    reviewed_by_name = Column(String(100), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    
    # Set when a negation gate took this count back (vehicle turned round / reversed out).
    negated_at = Column(DateTime, nullable=True, index=True)

    # Associated Parking Ticket
    ticket_id = Column(Integer, ForeignKey("parking_tickets.id"), nullable=True)
    
    camera = relationship("Camera", back_populates="events")
    ticket = relationship("ParkingTicket", back_populates="associated_events")
