from sqlalchemy import Column, Integer, String, DateTime, Text, ForeignKey
from datetime import datetime
from ..database import Base

class Alert(Base):
    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True, index=True)
    alert_type = Column(String(50), nullable=False, index=True)
    # Camera Offline, Camera Unstable, AI Processing Stopped, Low Processing FPS, 
    # Storage Warning, Stream Frozen, Ticket Mismatch, Configuration Changed, Unusual Traffic
    
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=True, index=True)
    site_name = Column(String(150), nullable=True)
    camera_id = Column(Integer, ForeignKey("cameras.id"), nullable=True, index=True)
    camera_name = Column(String(150), nullable=True)
    
    severity = Column(String(30), default="Medium") # Critical, High, Medium, Low
    message = Column(String(255), nullable=False)
    details_json = Column(Text, default="{}")
    
    status = Column(String(30), default="Active") # Active, Acknowledged, Resolved
    assigned_to_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    assigned_to_name = Column(String(100), nullable=True)
    
    resolution_notes = Column(Text, nullable=True)
    acknowledged_at = Column(DateTime, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
