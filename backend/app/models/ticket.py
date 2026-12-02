from sqlalchemy import Column, Integer, String, Float, DateTime, Text, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from datetime import datetime
from ..database import Base

class ParkingTicket(Base):
    __tablename__ = "parking_tickets"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String(50), unique=True, index=True, nullable=False) # e.g. AI7S30Y26149782 (AI + company 7 + S + site 30 + Y + year 26 + increment 149782)
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False, index=True)
    company_id = Column(Integer, default=7, nullable=True) # Linked to PMS company (7 = KMC Karachi)
    
    entry_camera_id = Column(Integer, ForeignKey("cameras.id"), nullable=True)
    exit_camera_id = Column(Integer, ForeignKey("cameras.id"), nullable=True)
    
    vehicle_registration = Column(String(50), nullable=True, index=True) # e.g. ABC-1234
    vehicle_type = Column(String(50), default="car")
    
    entry_time = Column(DateTime, default=datetime.utcnow, index=True)
    exit_time = Column(DateTime, nullable=True)
    duration_minutes = Column(Integer, default=0)
    
    amount = Column(Float, default=150.0)
    payment_status = Column(String(30), default="Paid") # Paid, Unpaid, Waived
    ticket_status = Column(String(30), default="Active") # Active, Closed, Cancelled
    
    # AI Reconciliation Fields (Section 7.3)
    ai_match_status = Column(String(40), default="Matched") # Matched, Unmatched, Review Required
    match_confidence = Column(Float, default=0.95)
    discrepancy_type = Column(String(100), nullable=True) 
    # None, ticket_without_event, event_without_ticket, possible_duplicate_ticket, 
    # inconsistent_timestamps, wrong_camera_site, registration_mismatch
    
    reconciliation_notes = Column(Text, nullable=True)
    external_pms_ref = Column(String(100), nullable=True) # Reference in legacy PMS
    snapshot_url = Column(String(255), nullable=True) # Direct crossing evidence snapshot URL
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    site = relationship("Site", back_populates="tickets")
    associated_events = relationship("VehicleEvent", back_populates="ticket")
