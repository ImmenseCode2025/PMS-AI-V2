from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List, Optional
from datetime import datetime

from sqlalchemy import func
from ..database import get_db
from ..vehicle_classes import filter_values
from ..models.vehicle_event import VehicleEvent
from ..models.ticket import ParkingTicket
from ..models.camera import Camera
from ..models.user import User
from ..schemas import EventResponse, EventReviewUpdate, VehicleTypeCorrection
from ..services.classification_service import CorrectionError, correct_event_type
from ..services.auth_service import get_current_user, require_role, apply_site_scope, ensure_site_access, should_mask_plates, mask_plate
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="/events", tags=["Vehicle Events & History"])


def _event_response(e: VehicleEvent, camera_name: str, current_user: User) -> EventResponse:
    """Response model for an event; plates are masked on the copy, never on the ORM row (A.8.11)."""
    resp = EventResponse.model_validate(e)
    resp.camera_name = camera_name
    if should_mask_plates(current_user):
        resp.license_plate = mask_plate(resp.license_plate)
    return resp

@router.get("", response_model=List[EventResponse])
def list_events(
    site_id: Optional[int] = Query(None),
    camera_id: Optional[int] = Query(None),
    direction: Optional[str] = Query(None),
    vehicle_class: Optional[str] = Query(None),
    review_status: Optional[str] = Query(None),
    limit: int = Query(50, le=500),
    offset: int = Query(0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = apply_site_scope(db.query(VehicleEvent), VehicleEvent.site_id, current_user)
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    if site_id:
        query = query.filter(VehicleEvent.site_id == site_id)
    if camera_id:
        query = query.filter(VehicleEvent.camera_id == camera_id)
    if direction:
        query = query.filter(VehicleEvent.direction == direction)
    if vehicle_class:
        # One type or several, comma-separated ("car,suv").
        query = query.filter(func.lower(VehicleEvent.vehicle_class).in_(filter_values(vehicle_class)))
    if review_status:
        query = query.filter(VehicleEvent.review_status == review_status)

    events = query.order_by(VehicleEvent.timestamp.desc()).offset(offset).limit(limit).all()
    
    # Enrich with camera name
    cam_names = {c.id: c.name for c in db.query(Camera).all()}
    resp = []
    for e in events:
        resp.append(_event_response(e, cam_names.get(e.camera_id, f"Camera #{e.camera_id}"), current_user))
    return resp

@router.get("/{event_id}", response_model=EventResponse)
def get_event(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    e = db.query(VehicleEvent).filter(VehicleEvent.id == event_id).first()
    if not e:
        raise HTTPException(status_code=404, detail="Vehicle event not found")
    ensure_site_access(current_user, e.site_id)
    
    cam = db.query(Camera).filter(Camera.id == e.camera_id).first()
    return _event_response(e, cam.name if cam else f"Camera #{e.camera_id}", current_user)

@router.put("/{event_id}/review", response_model=EventResponse)
def review_event(
    event_id: int,
    payload: EventReviewUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Auditor"]))
):
    e = db.query(VehicleEvent).filter(VehicleEvent.id == event_id).first()
    if not e:
        raise HTTPException(status_code=404, detail="Vehicle event not found")
    ensure_site_access(current_user, e.site_id)

    old_status = e.review_status
    e.review_status = payload.review_status
    e.review_notes = payload.review_notes
    if payload.ticket_id is not None:
        linked_ticket = db.query(ParkingTicket.id, ParkingTicket.site_id).filter(ParkingTicket.id == payload.ticket_id).first()
        if not linked_ticket:
            raise HTTPException(status_code=404, detail=f"Parking ticket #{payload.ticket_id} not found")
        ensure_site_access(current_user, linked_ticket.site_id)
        e.ticket_id = payload.ticket_id
    e.reviewed_by_id = current_user.id
    e.reviewed_by_name = current_user.full_name
    e.reviewed_at = datetime.utcnow()
    db.commit()
    db.refresh(e)

    log_audit_event(
        db=db,
        action="EVENT_REVIEW_UPDATE",
        resource_type="VehicleEvent",
        resource_id=str(e.id),
        actor=current_user,
        details={
            "old_status": old_status,
            "new_status": e.review_status,
            "notes": e.review_notes,
            "ticket_id": e.ticket_id
        }
    )
    cam = db.query(Camera).filter(Camera.id == e.camera_id).first()
    return _event_response(e, cam.name if cam else f"Camera #{e.camera_id}", current_user)


@router.post("/{event_id}/correct-type")
def correct_event_vehicle_type(
    event_id: int,
    payload: VehicleTypeCorrection,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Auditor"]))
):
    """Set the true vehicle type of a counted vehicle; reprices its unpaid ticket
    and files the vehicle image as a training example."""
    e = db.query(VehicleEvent).filter(VehicleEvent.id == event_id).first()
    if not e:
        raise HTTPException(status_code=404, detail="Vehicle event not found")
    ensure_site_access(current_user, e.site_id)
    try:
        return correct_event_type(db, e, payload.vehicle_type, current_user)
    except CorrectionError as ex:
        raise HTTPException(status_code=400, detail=str(ex))
