import csv
import io
from datetime import date, datetime, time, timedelta
from typing import Dict, Iterable, List, Optional
from sqlalchemy.orm import Session
from sqlalchemy import func

from ..models.vehicle_event import VehicleEvent
from ..models.site import Site
from ..models.camera import Camera
from ..vehicle_classes import count_key, empty_counts
from .auth_service import mask_plate

KARACHI_UTC_OFFSET = timedelta(hours=5)

def _apply_site_and_date_filters(
    query,
    site_id: Optional[int],
    start_date: Optional[date],
    end_date: Optional[date],
    site_ids: Optional[Iterable[int]] = None,
):
    if site_id:
        query = query.filter(VehicleEvent.site_id == site_id)
    if site_ids is not None:
        # Site-scoped callers (A.8.3): restrict to the caller's sites; None = unrestricted.
        query = query.filter(VehicleEvent.site_id.in_(list(site_ids) or [-1]))
    if start_date and end_date:
        start_utc = datetime.combine(start_date, time.min) - KARACHI_UTC_OFFSET
        end_utc = datetime.combine(end_date + timedelta(days=1), time.min) - KARACHI_UTC_OFFSET
        query = query.filter(VehicleEvent.timestamp >= start_utc, VehicleEvent.timestamp < end_utc)
    return query

def get_vehicle_analytics(
    db: Session,
    site_id: Optional[int] = None,
    days: int = 7,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    site_ids: Optional[Iterable[int]] = None,
) -> Dict:
    query = db.query(VehicleEvent).filter(VehicleEvent.negated_at.is_(None))
    query = _apply_site_and_date_filters(query, site_id, start_date, end_date, site_ids)
    if not (start_date and end_date):
        query = query.filter(VehicleEvent.timestamp >= datetime.utcnow() - timedelta(days=days))
    events = query.all()

    # Direction breakdown
    direction_counts = {"Forward": 0, "Backward": 0, "Left": 0, "Right": 0}
    for e in events:
        d = e.direction or "Forward"
        direction_counts[d] = direction_counts.get(d, 0) + 1

    # Vehicle class breakdown
    class_counts = empty_counts()
    for e in events:
        c = count_key(e.vehicle_class or "car")
        class_counts[c] = class_counts.get(c, 0) + 1

    # Hourly distribution (0-23 hours)
    hourly_counts = [0] * 24
    for e in events:
        if e.timestamp:
            hourly_counts[(e.timestamp + KARACHI_UTC_OFFSET).hour] += 1

    # Peak hour
    peak_hour = hourly_counts.index(max(hourly_counts)) if sum(hourly_counts) > 0 else 14

    return {
        "total_vehicles": len(events),
        "direction_breakdown": direction_counts,
        "class_breakdown": class_counts,
        "hourly_distribution": hourly_counts,
        "peak_hour": f"{peak_hour:02d}:00 - {(peak_hour+1)%24:02d}:00",
        "estimated_turnover_rate": round(
            len(events) / max(1, ((end_date - start_date).days + 1 if start_date and end_date else days) * 24),
            1
        )
    }

def export_events_csv(
    db: Session,
    site_id: Optional[int] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    site_ids: Optional[Iterable[int]] = None,
    mask_plates: bool = False,
) -> str:
    query = db.query(VehicleEvent).filter(VehicleEvent.negated_at.is_(None)).order_by(VehicleEvent.timestamp.desc())
    query = _apply_site_and_date_filters(query, site_id, start_date, end_date, site_ids)
    events = query.all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Event ID", "Event Code", "Site ID", "Camera ID", "Tracking ID",
        "Vehicle Class", "Direction", "Confidence", "Timestamp", "Review Status", "Ticket ID",
        "License Plate"
    ])

    for e in events:
        writer.writerow([
            e.id, e.event_code, e.site_id, e.camera_id, e.tracking_id,
            e.vehicle_class, e.direction, e.confidence, e.timestamp.isoformat() if e.timestamp else "",
            e.review_status, e.ticket_id or "",
            # A.8.11: masked for roles that must not see full registrations.
            (mask_plate(e.license_plate) if mask_plates else e.license_plate) or ""
        ])

    return output.getvalue()
