from typing import Optional, List, Dict, Any, Literal
from datetime import datetime
from pydantic import BaseModel, Field

from ..vehicle_classes import DEFAULT_ENABLED_CLASSES_CSV

# Auth & User Schemas
class LoginRequest(BaseModel):
    username: str
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: Dict[str, Any]

class UserBase(BaseModel):
    username: str
    email: str
    full_name: str
    role: str = "Monitoring Operator"
    is_active: bool = True
    assigned_site_ids: Optional[str] = "[]"

class UserCreate(UserBase):
    password: str

class UserUpdate(BaseModel):
    email: Optional[str] = None
    full_name: Optional[str] = None
    role: Optional[str] = None
    is_active: Optional[bool] = None
    assigned_site_ids: Optional[str] = None

class UserResponse(UserBase):
    id: int
    last_login: Optional[datetime] = None
    locked_until: Optional[datetime] = None
    must_change_password: Optional[bool] = False
    mfa_enabled: Optional[bool] = False
    created_at: datetime
    class Config:
        from_attributes = True

# Company Schemas
class CompanyResponse(BaseModel):
    id: int
    name: str
    shortCode: Optional[str] = None
    status: Optional[str] = "active"

# Site Schemas
class SiteBase(BaseModel):
    code: str
    name: str
    address: str
    city: str = "Karachi"
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    site_manager_name: Optional[str] = None
    time_zone: str = "Asia/Karachi"
    operating_hours: str = "24/7 (Mon - Sun)"
    status: str = "Active"
    total_capacity: int = 500
    company_id: Optional[int] = 7
    notes: Optional[str] = None

class SiteCreate(SiteBase):
    site_manager_id: Optional[int] = None

class SiteUpdate(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    status: Optional[str] = None
    total_capacity: Optional[int] = None
    operating_hours: Optional[str] = None
    notes: Optional[str] = None

class SiteResponse(SiteBase):
    id: int
    current_occupancy: int = 0
    total_cameras: int = 0
    online_cameras: int = 0
    today_vehicle_count: int = 0
    created_at: datetime
    class Config:
        from_attributes = True

# Camera Schemas
class CameraBase(BaseModel):
    code: str
    name: str
    site_id: int
    company_id: Optional[int] = 7
    location: str = "North Gate Entry"
    camera_type: str = "Entrance"
    source_type: str = "Synthetic CCTV"
    stream_url: str = "mock://stream/cam-1"
    resolution: str = "1920x1080"
    expected_fps: int = 25
    orientation: str = "Overhead 45deg Facing Inward"
    manufacturer: str = "Hikvision / Dahua Compliant"
    model: str = "DS-2CD2T87G2-L"
    enabled_directions: str = "Forward,Backward"
    notes: Optional[str] = None

class CameraCreate(CameraBase):
    stream_username: Optional[str] = None
    stream_password: Optional[str] = None

class CameraUpdate(BaseModel):
    name: Optional[str] = None
    location: Optional[str] = None
    camera_type: Optional[str] = None
    source_type: Optional[str] = None
    stream_url: Optional[str] = None
    enabled_directions: Optional[str] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None

class CameraResponse(CameraBase):
    id: int
    stream_status: str
    ai_processing: str
    config_status: str
    fps: float
    latency_ms: int
    last_frame_time: Optional[datetime] = None
    last_event_time: Optional[datetime] = None
    latest_error: Optional[str] = None
    ticket_type_counts: Dict[str, int] = Field(default_factory=dict)
    reconnect_attempts: int
    is_active: bool
    created_at: datetime
    class Config:
        from_attributes = True

# AI Configuration Schemas
class AIConfigCreate(BaseModel):
    camera_id: int
    name: str = "Calibration Profile"
    change_reason: str = "User adjusted counting gates"
    confidence_threshold: float = 0.45
    iou_threshold: float = 0.50
    tracking_max_age: int = 30
    deduplication_seconds: float = 3.0
    enabled_classes: str = DEFAULT_ENABLED_CLASSES_CSV
    regions_json: str = "[]"
    counting_lines_json: str = "[]"
    counting_rules_json: str = "[]"
    status: str = "Draft"

class AIConfigResponse(BaseModel):
    id: int
    camera_id: int
    version: int
    name: str
    status: str
    creator_name: str
    change_reason: str
    confidence_threshold: float
    iou_threshold: float
    tracking_max_age: int
    deduplication_seconds: float
    model_name: Optional[str] = None
    enabled_classes: str
    regions_json: str
    counting_lines_json: str
    counting_rules_json: str
    created_at: datetime
    published_at: Optional[datetime] = None
    class Config:
        from_attributes = True

# Vehicle Event Schemas
class EventResponse(BaseModel):
    id: int
    event_code: str
    site_id: int
    camera_id: int
    camera_name: Optional[str] = None
    tracking_id: int
    vehicle_class: str
    direction: str
    confidence: float
    speed_estimate_kmh: Optional[float] = None
    license_plate: Optional[str] = None
    snapshot_url: Optional[str] = None
    clip_url: Optional[str] = None
    timestamp: datetime
    review_status: str
    review_notes: Optional[str] = None
    ticket_id: Optional[int] = None
    class Config:
        from_attributes = True

class VehicleTypeCorrection(BaseModel):
    vehicle_type: str  # canonical class key, e.g. "rickshaw"

class EventReviewUpdate(BaseModel):
    review_status: str # Reviewed, Incorrect Classification, Requires Investigation
    review_notes: Optional[str] = None
    ticket_id: Optional[int] = None

# Ticket Schemas
class TicketGenerateRequest(BaseModel):
    site_id: int = 30
    vehicle_registration: Optional[str] = Field(default=None, max_length=50)
    vehicle_type: str = Field(default="car", min_length=1, max_length=50)
    amount: Optional[float] = Field(default=None, ge=0)  # None = use the site's price for this vehicle type
    payment_status: Literal["Paid", "Unpaid", "Waived"] = "Paid"
    ticket_status: Literal["Active", "Closed", "Cancelled"] = "Active"
    company_id: Optional[int] = 7
    custom_increment: Optional[int] = Field(default=None, ge=1, le=99_999_999)
    entry_camera_id: Optional[int] = None
    snapshot_url: Optional[str] = None

class TicketResponse(BaseModel):
    id: int
    ticket_number: str
    site_id: int
    site_name: Optional[str] = None
    company_id: Optional[int] = 7
    vehicle_registration: Optional[str] = None
    vehicle_type: str
    ticket_type: str = "Entrance"
    entry_time: datetime
    exit_time: Optional[datetime] = None
    duration_minutes: int
    amount: float
    payment_status: str
    ticket_status: str
    ai_match_status: str
    match_confidence: float
    discrepancy_type: Optional[str] = None
    external_pms_ref: Optional[str] = None
    snapshot_url: Optional[str] = None
    class Config:
        from_attributes = True

# Alert Schemas
class AlertResponse(BaseModel):
    id: int
    alert_type: str
    site_id: Optional[int] = None
    site_name: Optional[str] = None
    camera_id: Optional[int] = None
    camera_name: Optional[str] = None
    severity: str
    message: str
    status: str
    assigned_to_name: Optional[str] = None
    resolution_notes: Optional[str] = None
    created_at: datetime
    acknowledged_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    class Config:
        from_attributes = True
