from sqlalchemy import Column, Integer, String, Float, DateTime, Text, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from datetime import datetime
from ..config import settings
from ..database import Base
from ..vehicle_classes import DEFAULT_ENABLED_CLASSES_CSV

class AIConfiguration(Base):
    __tablename__ = "ai_configurations"

    id = Column(Integer, primary_key=True, index=True)
    camera_id = Column(Integer, ForeignKey("cameras.id"), nullable=False)
    version = Column(Integer, default=1, nullable=False) # 1, 2, 3...
    name = Column(String(100), default="Main Entrance Flow v1")
    status = Column(String(30), default="Published") # Draft, Published, Archived, Rolled_Back
    is_active = Column(Boolean, default=True)
    
    creator_id = Column(Integer, nullable=True)
    creator_name = Column(String(100), default="Super Admin")
    change_reason = Column(String(255), default="Initial camera calibration")
    
    # Model & Tracking settings
    model_name = Column(String(100), default=lambda: settings.AI_MODEL)
    confidence_threshold = Column(Float, default=0.45)
    iou_threshold = Column(Float, default=0.50)
    tracking_max_age = Column(Integer, default=30)
    deduplication_seconds = Column(Float, default=3.0)
    enabled_classes = Column(String(255), default=DEFAULT_ENABLED_CLASSES_CSV)
    
    # JSON strings for geometric definitions:
    # regions: list of {id, name, type: 'polygon'|'rectangle'|'exclusion', points: [{x,y}], role: 'entrance'|'exit'|'lane'|'queue'}
    regions_json = Column(Text, default="[]")
    
    # counting_lines: list of {id, name, p1: {x,y}, p2: {x,y}, normal_vector: {dx,dy}, enabled_directions: ['forward', 'backward']}
    counting_lines_json = Column(Text, default="[]")
    
    # rules: list of {id, code, region_id, line_id, direction: 'Forward'|'Backward'|'Left'|'Right', action: 'Increment', vehicle_classes: []}
    counting_rules_json = Column(Text, default="[]")

    created_at = Column(DateTime, default=datetime.utcnow)
    published_at = Column(DateTime, default=datetime.utcnow)

    camera = relationship("Camera", back_populates="configurations")
