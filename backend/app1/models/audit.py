from sqlalchemy import Column, Integer, String, DateTime, Text
from datetime import datetime
from ..database import Base

class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    actor_id = Column(Integer, nullable=True)
    actor_name = Column(String(100), default="System")
    actor_role = Column(String(50), default="Super Admin")
    
    action = Column(String(100), nullable=False, index=True) 
    # e.g., AUTH_LOGIN, CAMERA_STREAM_START, AI_CONFIG_PUBLISH, AI_CONFIG_ROLLBACK,
    # EVENT_REVIEW_UPDATE, TICKET_RECONCILE, SITE_CREATE, REPORT_EXPORT
    
    resource_type = Column(String(50), nullable=False, index=True) # Camera, AIConfig, Site, Ticket, Event, User, System
    resource_id = Column(String(50), nullable=True)
    
    details_json = Column(Text, default="{}")
    outcome = Column(String(30), default="Success") # Success, Failure
    ip_address = Column(String(50), default="127.0.0.1")
    timestamp = Column(DateTime, default=datetime.utcnow, index=True)

    # ISO 27001 A.8.15: hash chain makes edits or deletions of audit records detectable.
    prev_hash = Column(String(64), nullable=True)
    entry_hash = Column(String(64), nullable=True, index=True)
