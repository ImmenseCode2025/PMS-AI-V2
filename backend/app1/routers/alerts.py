from fastapi import APIRouter, Depends, HTTPException, Query, Body
from sqlalchemy.orm import Session
from typing import List, Optional

from ..database import get_db
from ..models.alert import Alert
from ..models.user import User
from ..schemas import AlertResponse
from ..services.auth_service import get_current_user, require_role, apply_site_scope, ensure_site_access
from ..services.alert_service import acknowledge_alert, resolve_alert
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="/alerts", tags=["Alerts & Notifications"])


def _ensure_alert_access(db: Session, alert_id: int, user: User) -> None:
    alert = db.query(Alert).filter(Alert.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    ensure_site_access(user, alert.site_id)

@router.get("", response_model=List[AlertResponse])
def list_alerts(
    status: Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    site_id: Optional[int] = Query(None),
    camera_id: Optional[int] = Query(None),
    limit: int = Query(50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = apply_site_scope(db.query(Alert), Alert.site_id, current_user)
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    if status:
        query = query.filter(Alert.status == status)
    if severity:
        query = query.filter(Alert.severity == severity)
    if site_id:
        query = query.filter(Alert.site_id == site_id)
    if camera_id:
        query = query.filter(Alert.camera_id == camera_id)

    return query.order_by(Alert.created_at.desc()).limit(limit).all()

@router.post("/{alert_id}/acknowledge", response_model=AlertResponse)
def acknowledge_system_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator"]))
):
    _ensure_alert_access(db, alert_id, current_user)
    alert = acknowledge_alert(db, alert_id, current_user.id, current_user.full_name)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    log_audit_event(db, "ALERT_ACKNOWLEDGE", "Alert", str(alert.id), current_user)
    return alert

@router.post("/{alert_id}/resolve", response_model=AlertResponse)
def resolve_system_alert(
    alert_id: int,
    notes: str = Body(..., embed=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator"]))
):
    _ensure_alert_access(db, alert_id, current_user)
    alert = resolve_alert(db, alert_id, notes)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    log_audit_event(db, "ALERT_RESOLVE", "Alert", str(alert.id), current_user, details={"notes": notes})
    return alert
