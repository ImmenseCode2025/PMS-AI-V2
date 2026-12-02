from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, ForeignKey, Float
from sqlalchemy.orm import relationship
from datetime import datetime
from ..database import Base

class Camera(Base):
    __tablename__ = "cameras"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(50), unique=True, index=True, nullable=False) # e.g. CAM-ENT-01
    name = Column(String(150), nullable=False) # e.g. North Gate Entry High Angle
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False)
    company_id = Column(Integer, default=7, nullable=True) # Linked to PMS company (7 = KMC Karachi)
    location = Column(String(100), default="North Gate Entry") # Entrance, Exit, Lane 1, Ramp A
    camera_type = Column(String(50), default="Fixed CCTV")
    source_type = Column(String(50), default="Synthetic CCTV") # RTSP, Video File, Synthetic CCTV
    stream_url = Column(String(255), default="mock://stream/cam-1")
    stream_username = Column(String(100), nullable=True) # Protected, never sent to frontend directly
    stream_password = Column(String(100), nullable=True) # Protected
    
    stream_status = Column(String(30), default="Online") # Online, Offline, Unstable
    ai_processing = Column(String(30), default="Running") # Running, Stopped, Error
    config_status = Column(String(30), default="Configured") # Configured, Not Configured
    
    last_frame_time = Column(DateTime, nullable=True)
    last_event_time = Column(DateTime, nullable=True)
    fps = Column(Float, default=15.0)
    latency_ms = Column(Integer, default=180)
    resolution = Column(String(30), default="1920x1080")
    expected_fps = Column(Integer, default=25)
    orientation = Column(String(50), default="Overhead 45deg Facing Inward")
    manufacturer = Column(String(100), default="Hikvision / Dahua Compliant")
    model = Column(String(100), default="DS-2CD2T87G2-L")
    installation_date = Column(String(50), default="2026-01-15")
    
    enabled_directions = Column(String(100), default="Forward,Backward") # Forward, Backward, Left, Right
    latest_error = Column(Text, nullable=True)
    reconnect_attempts = Column(Integer, default=0)
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    site = relationship("Site", back_populates="cameras")
    configurations = relationship("AIConfiguration", back_populates="camera", cascade="all, delete-orphan")
    events = relationship("VehicleEvent", back_populates="camera")
