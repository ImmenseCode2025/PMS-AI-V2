from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session
from typing import Optional, Dict
from datetime import datetime, date

from ..database import get_db
from ..models.camera import Camera
from ..models.site import Site
from ..models.vehicle_event import VehicleEvent
from ..models.ticket import ParkingTicket
from ..models.alert import Alert
from ..models.user import User
from ..services.auth_service import get_current_user, apply_site_scope, ensure_site_access
from ..services.processing_client import get_processing_health
from ..services.time_utils import local_day_start_utc

router = APIRouter(prefix="/monitoring", tags=["Live Monitoring"])

@router.get("/summary")
def get_monitoring_summary(site_id: Optional[int] = Query(None), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    site_tz = None
    if site_id:
        site_tz = db.query(Site.time_zone).filter(Site.id == site_id).scalar()
    today_start = local_day_start_utc(site_tz)

    # Camera query (archived cameras are not part of the fleet)
    cam_query = apply_site_scope(db.query(Camera).filter(Camera.is_active.is_(True)), Camera.site_id, current_user)
    if site_id:
        cam_query = cam_query.filter(Camera.site_id == site_id)
    cameras = cam_query.all()

    health_map = get_processing_health()
    for camera in cameras:
        health = health_map.get(str(camera.id)) or health_map.get(camera.id)
        if health:
            camera.stream_status = health.get("stream_status", camera.stream_status)

    total_cameras = len(cameras)
    online_cameras = sum(1 for c in cameras if c.stream_status == "Online")
    offline_cameras = total_cameras - online_cameras

    # Direction breakdown, aggregated in SQL. This endpoint is polled every few
    # seconds by Live Monitoring, so it must not load every event of the day.
    evt_query = db.query(VehicleEvent.direction, func.count(VehicleEvent.id)).filter(
        VehicleEvent.timestamp >= today_start,
        VehicleEvent.negated_at.is_(None),
    )
    evt_query = apply_site_scope(evt_query, VehicleEvent.site_id, current_user)
    if site_id:
        evt_query = evt_query.filter(VehicleEvent.site_id == site_id)
    direction_counts = {"Forward": 0, "Backward": 0, "Left": 0, "Right": 0}
    events_today_count = 0
    for direction, count in evt_query.group_by(VehicleEvent.direction).all():
        d = direction or "Forward"
        direction_counts[d] = direction_counts.get(d, 0) + count
        events_today_count += count

    # Incoming = Forward, Outgoing = Backward
    incoming = direction_counts["Forward"]
    outgoing = direction_counts["Backward"]

    # Active Tickets & Occupancy
    ticket_query = apply_site_scope(
        db.query(ParkingTicket).filter(ParkingTicket.ticket_status == "Active"), ParkingTicket.site_id, current_user
    )
    if site_id:
        ticket_query = ticket_query.filter(ParkingTicket.site_id == site_id)
    active_tickets_count = ticket_query.count()

    total_capacity = 0
    if site_id:
        s = db.query(Site).filter(Site.id == site_id).first()
        if s:
            total_capacity = s.total_capacity
    else:
        total_capacity = sum(s.total_capacity or 0 for s in apply_site_scope(db.query(Site), Site.id, current_user).all()) or 1000

    current_occupancy = min(total_capacity, max(0, active_tickets_count + int(events_today_count * 0.12)))

    # Recent 10 events
    recent_query = apply_site_scope(db.query(VehicleEvent), VehicleEvent.site_id, current_user)
    if site_id:
        recent_query = recent_query.filter(VehicleEvent.site_id == site_id)
    recent_events = recent_query.order_by(VehicleEvent.timestamp.desc()).limit(10).all()

    # Active alerts
    alert_query = apply_site_scope(db.query(Alert).filter(Alert.status == "Active"), Alert.site_id, current_user)
    if site_id:
        alert_query = alert_query.filter(Alert.site_id == site_id)
    active_alerts = alert_query.order_by(Alert.created_at.desc()).limit(5).all()

    return {
        "kpis": {
            "today_total_vehicles": events_today_count,
            "incoming": incoming,
            "outgoing": outgoing,
            "total_cameras": total_cameras,
            "online_cameras": online_cameras,
            "offline_cameras": offline_cameras,
            "active_tickets": active_tickets_count,
            "current_occupancy": current_occupancy,
            "total_capacity": total_capacity,
            "occupancy_rate_percent": round((current_occupancy / max(1, total_capacity)) * 100, 1)
        },
        "direction_counters": direction_counts,
        "recent_events": [
            {
                "id": e.id,
                "event_code": e.event_code,
                "camera_id": e.camera_id,
                "tracking_id": e.tracking_id,
                "vehicle_class": e.vehicle_class,
                "direction": e.direction,
                "confidence": e.confidence,
                "timestamp": e.timestamp.isoformat() if e.timestamp else None,
                "snapshot_url": e.snapshot_url
            }
            for e in recent_events
        ],
        "active_alerts": [
            {
                "id": a.id,
                "alert_type": a.alert_type,
                "message": a.message,
                "severity": a.severity,
                "camera_name": a.camera_name,
                "created_at": a.created_at.isoformat() if a.created_at else None
            }
            for a in active_alerts
        ]
    }
