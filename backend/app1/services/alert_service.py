import json
import logging
from datetime import datetime
from typing import Optional, Dict, Any, List
from sqlalchemy.orm import Session
from ..models.alert import Alert

logger = logging.getLogger("alert_service")

def create_alert(
    db: Session,
    alert_type: str,
    message: str,
    severity: str = "Medium",
    site_id: Optional[int] = None,
    site_name: Optional[str] = None,
    camera_id: Optional[int] = None,
    camera_name: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None
) -> Alert:
    # Deduplicate recent active alert of the same type for the same camera/site
    existing = db.query(Alert).filter(
        Alert.alert_type == alert_type,
        Alert.camera_id == camera_id,
        Alert.status == "Active"
    ).first()

    if existing:
        existing.message = message
        existing.details_json = json.dumps(details or {})
        existing.severity = severity
        db.commit()
        db.refresh(existing)
        return existing

    alert = Alert(
        alert_type=alert_type,
        message=message,
        severity=severity,
        site_id=site_id,
        site_name=site_name,
        camera_id=camera_id,
        camera_name=camera_name,
        details_json=json.dumps(details or {}),
        status="Active",
        created_at=datetime.utcnow()
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    return alert

def acknowledge_alert(db: Session, alert_id: int, user_id: int, user_name: str) -> Optional[Alert]:
    alert = db.query(Alert).filter(Alert.id == alert_id).first()
    if alert:
        alert.status = "Acknowledged"
        alert.assigned_to_id = user_id
        alert.assigned_to_name = user_name
        alert.acknowledged_at = datetime.utcnow()
        db.commit()
        db.refresh(alert)
    return alert

def resolve_alert(db: Session, alert_id: int, notes: str) -> Optional[Alert]:
    alert = db.query(Alert).filter(Alert.id == alert_id).first()
    if alert:
        alert.status = "Resolved"
        alert.resolution_notes = notes
        alert.resolved_at = datetime.utcnow()
        db.commit()
        db.refresh(alert)
    return alert
