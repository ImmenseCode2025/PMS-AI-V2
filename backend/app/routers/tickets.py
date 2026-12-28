from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, selectinload
from typing import List, Optional
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo
import random

from sqlalchemy import and_, func, or_
from ..database import get_db
from ..vehicle_classes import filter_values
from ..models.ticket import ParkingTicket
from ..models.camera import Camera
from ..models.site import Site
from ..models.vehicle_event import VehicleEvent
from ..models.user import User
from ..schemas import TicketResponse, TicketGenerateRequest, VehicleTypeCorrection
from ..services.classification_service import CorrectionError, correct_event_type, ticket_can_be_repriced
from ..services.site_pricing_service import resolve_ticket_amount
from ..vehicle_classes import normalize_class
from ..services.auth_service import (
    get_current_user, require_role, apply_site_scope, ensure_site_access, get_user_site_ids,
    should_mask_plates, mask_plate,
)
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="/tickets", tags=["Parking Ticket Management"])


def _set_ticket_types(db: Session, tickets, mask_plates: bool = False) -> List[TicketResponse]:
    """Build display responses for tickets.

    Display-only values (site name, ticket type, fallback snapshot, masked plate)
    are set on the response models, never on the ORM objects, so nothing shown
    to the caller can be flushed back to the database (A.8.11).
    """
    site_ids = {ticket.site_id for ticket in tickets if ticket.site_id is not None}
    site_names = {
        site.id: site.name
        for site in db.query(Site).filter(Site.id.in_(site_ids)).all()
    } if site_ids else {}
    camera_ids = {
        camera_id
        for ticket in tickets
        for camera_id in (ticket.entry_camera_id, ticket.exit_camera_id)
        if camera_id is not None
    }
    camera_types = {
        camera.id: str(camera.camera_type or "").strip().lower()
        for camera in db.query(Camera).filter(Camera.id.in_(camera_ids)).all()
    } if camera_ids else {}
    responses = []
    for ticket in tickets:
        resp = TicketResponse.model_validate(ticket)
        resp.site_name = site_names.get(ticket.site_id)
        if ticket.exit_camera_id:
            resp.ticket_type = "Exit"
        elif ticket.entry_camera_id:
            role = camera_types.get(ticket.entry_camera_id)
            resp.ticket_type = role.title() if role in {"entrance", "exit"} else "Entrance"
        else:
            resp.ticket_type = "Exit" if ticket.exit_time else "Entrance"
        if not resp.snapshot_url and ticket.associated_events:
            for ev in ticket.associated_events:
                if ev.snapshot_url:
                    resp.snapshot_url = ev.snapshot_url
                    break
        if mask_plates:
            resp.vehicle_registration = mask_plate(resp.vehicle_registration)
        responses.append(resp)
    return responses

def _exit_camera_ids(db: Session) -> List[int]:
    return [
        camera_id for camera_id, camera_type in db.query(Camera.id, Camera.camera_type).all()
        if str(camera_type or "").strip().lower() == "exit"
    ]


# The same rule _set_ticket_types uses for the "Type" shown on each ticket, written
# as SQL so the Entrance/Exit filter also pages and totals correctly:
# Exit = made by an exit camera, or by an entry camera whose role is "exit", or
# (no camera recorded) has an exit time. Every other ticket is an Entrance.
def _exit_ticket_condition(db: Session):
    exit_ids = _exit_camera_ids(db)
    conditions = [
        ParkingTicket.exit_camera_id.isnot(None),
        and_(ParkingTicket.entry_camera_id.is_(None), ParkingTicket.exit_time.isnot(None)),
    ]
    if exit_ids:
        conditions.append(ParkingTicket.entry_camera_id.in_(exit_ids))
    return or_(*conditions)


def _entrance_ticket_condition(db: Session):
    exit_ids = _exit_camera_ids(db)
    entry_not_exit = ParkingTicket.entry_camera_id.isnot(None)
    if exit_ids:
        entry_not_exit = and_(entry_not_exit, ParkingTicket.entry_camera_id.notin_(exit_ids))
    return and_(
        ParkingTicket.exit_camera_id.is_(None),
        or_(entry_not_exit, and_(ParkingTicket.entry_camera_id.is_(None), ParkingTicket.exit_time.is_(None))),
    )


MAX_HOUR_FILTER_DAYS = 400


def _filter_local_hour(query, hour: int, start_date: Optional[date], end_date: Optional[date],
                       site_timezone: ZoneInfo):
    """Keep tickets whose crossing time (entry_time, stored in UTC) falls in the
    given local hour on any day of the date range. Without a start date the range
    starts at the earliest matching ticket; without an end date it ends today."""
    if end_date is None:
        end_date = datetime.now(site_timezone).date()
    if start_date is None:
        earliest = query.with_entities(func.min(ParkingTicket.entry_time)).scalar()
        if earliest is None:
            return query
        start_date = earliest.replace(tzinfo=timezone.utc).astimezone(site_timezone).date()
    start_date = max(start_date, end_date - timedelta(days=MAX_HOUR_FILTER_DAYS))
    windows = []
    day = start_date
    while day <= end_date:
        start_local = datetime.combine(day, time(hour), tzinfo=site_timezone)
        start_utc = start_local.astimezone(timezone.utc).replace(tzinfo=None)
        end_utc = (start_local + timedelta(hours=1)).astimezone(timezone.utc).replace(tzinfo=None)
        windows.append(and_(ParkingTicket.entry_time >= start_utc, ParkingTicket.entry_time < end_utc))
        day += timedelta(days=1)
    return query.filter(or_(*windows)) if windows else query.filter(False)


@router.get("", response_model=List[TicketResponse])
def list_tickets(
    site_id: Optional[int] = Query(None),
    ticket_status: Optional[str] = Query(None),
    ai_match_status: Optional[str] = Query(None),
    vehicle_type: Optional[str] = Query(None),
    ticket_type: Optional[str] = Query(None, description="entrance or exit"),
    hour: Optional[int] = Query(None, ge=0, le=23, description="Local hour of the crossing time, 0-23"),
    search: Optional[str] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    limit: int = Query(50, ge=0, le=500),
    offset: int = Query(0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = apply_site_scope(
        db.query(ParkingTicket).options(selectinload(ParkingTicket.associated_events)),
        ParkingTicket.site_id,
        current_user,
    )
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    if site_id:
        query = query.filter(ParkingTicket.site_id == site_id)
    if ticket_status:
        query = query.filter(ParkingTicket.ticket_status == ticket_status)
    else:
        # Tickets cancelled by a negation gate no longer count. They stay in the
        # database for audit and are listed with ?ticket_status=Cancelled.
        query = query.filter(ParkingTicket.ticket_status.is_distinct_from("Cancelled"))
    if ai_match_status:
        query = query.filter(ParkingTicket.ai_match_status == ai_match_status)
    if vehicle_type:
        # One type or several, comma-separated ("car,suv").
        query = query.filter(func.lower(ParkingTicket.vehicle_type).in_(filter_values(vehicle_type)))
    if ticket_type:
        direction = ticket_type.strip().lower()
        if direction not in {"entrance", "exit"}:
            raise HTTPException(status_code=422, detail="ticket_type must be entrance or exit")
        query = query.filter(_exit_ticket_condition(db) if direction == "exit" else _entrance_ticket_condition(db))
    if search:
        s = f"%{search}%"
        query = query.filter(
            (ParkingTicket.ticket_number.ilike(s)) | (ParkingTicket.vehicle_registration.ilike(s))
        )

    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=422, detail="Start date must be on or before end date")
    if start_date or end_date or hour is not None:
        timezone_name = "Asia/Karachi"
        if site_id:
            site = db.query(Site).filter(Site.id == site_id).first()
            if site and site.time_zone:
                timezone_name = site.time_zone
        try:
            site_timezone = ZoneInfo(timezone_name)
        except Exception:
            site_timezone = ZoneInfo("Asia/Karachi")
        if hour is not None:
            query = _filter_local_hour(query, hour, start_date, end_date, site_timezone)
        if start_date:
            start_local = datetime.combine(start_date, time.min, tzinfo=site_timezone)
            query = query.filter(ParkingTicket.entry_time >= start_local.astimezone(timezone.utc).replace(tzinfo=None))
        if end_date:
            end_exclusive_local = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=site_timezone)
            query = query.filter(ParkingTicket.entry_time < end_exclusive_local.astimezone(timezone.utc).replace(tzinfo=None))

    ordered_query = query.order_by(ParkingTicket.entry_time.desc())
    tickets = ordered_query.all() if limit == 0 else ordered_query.offset(offset).limit(limit).all()
    return _set_ticket_types(db, tickets, should_mask_plates(current_user))

@router.get("/preview-number")
def preview_ticket_number(
    site_id: int = Query(30),
    company_id: Optional[int] = Query(None),
    increment: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Previews ticket number for given parameters following the authoritative format:
    AI{company_id}S{site_id}Y{year}{increment} (e.g. AI7S30Y26149782).
    """
    ensure_site_access(current_user, site_id)
    from ..services.ticket_service import generate_ticket_number
    ticket_num = generate_ticket_number(
        site_id=site_id,
        company_id=company_id,
        increment=increment,
        db=db
    )
    return {
        "site_id": site_id,
        "company_id": company_id or 7,
        "preview_ticket_number": ticket_num,
        "specification": "AI{company_id}S{site_id}Y{year}{increment}"
    }

@router.post("/generate", response_model=TicketResponse)
def generate_ticket(
    payload: TicketGenerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator"]))
):
    """
    Generates a new AI Parking Ticket formatted according to:
    AI{company_id}S{site_id}Y{year}{increment} (e.g. AI7S30Y26149782).
    """
    from ..services.ticket_service import create_ai_ticket
    ensure_site_access(current_user, payload.site_id)
    if payload.entry_camera_id is not None:
        entry_camera = db.query(Camera).filter(Camera.id == payload.entry_camera_id).first()
        if entry_camera:
            ensure_site_access(current_user, entry_camera.site_id)
    if payload.custom_increment is not None and current_user.role not in ("Super Admin", "Administrator"):
        raise HTTPException(status_code=403, detail="Only administrators can set a custom ticket increment")
    ticket = create_ai_ticket(
        db=db,
        site_id=payload.site_id,
        vehicle_registration=payload.vehicle_registration,
        vehicle_type=payload.vehicle_type,
        amount=payload.amount,
        payment_status=payload.payment_status,
        ticket_status=payload.ticket_status,
        entry_camera_id=payload.entry_camera_id,
        custom_increment=payload.custom_increment,
        company_id=payload.company_id,
        snapshot_url=payload.snapshot_url
    )

    log_audit_event(
        db=db,
        action="TICKET_AI_GENERATE",
        resource_type="ParkingTicket",
        actor=current_user,
        details={
            "ticket_number": ticket.ticket_number,
            "site_id": ticket.site_id,
            "vehicle_registration": ticket.vehicle_registration
        }
    )

    return _set_ticket_types(db, [ticket], should_mask_plates(current_user))[0]

@router.get("/{ticket_id}", response_model=TicketResponse)
def get_ticket(ticket_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    t = db.query(ParkingTicket).filter(ParkingTicket.id == ticket_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Parking ticket not found")
    ensure_site_access(current_user, t.site_id)
    return _set_ticket_types(db, [t], should_mask_plates(current_user))[0]

@router.post("/sync")
def sync_tickets_from_pms(
    site_id: Optional[int] = Query(None),
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))
):
    """
    Performs sync with authoritative Parking Management System (pms.parking_token).
    """
    from ..services.ticket_service import sync_pms_tokens
    scope = get_user_site_ids(current_user)
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    if site_id is not None or scope is None:
        result = sync_pms_tokens(db=db, site_id=site_id, limit=limit)
    else:
        # Site-scoped users may only pull PMS tokens for their own sites (A.8.3).
        result = {"status": "Success", "synced_count": 0, "message": "No assigned sites to synchronize."}
        for scoped_site_id in sorted(scope):
            site_result = sync_pms_tokens(db=db, site_id=scoped_site_id, limit=limit)
            if site_result.get("status") != "Success":
                result = site_result
                break
            result["synced_count"] += site_result.get("synced_count", 0)
            result["message"] = f"Successfully synchronized {result['synced_count']} tickets from PMS parking_token."

    log_audit_event(
        db=db,
        action="TICKET_PMS_SYNC",
        resource_type="ParkingTicket",
        actor=current_user,
        details={"site_id": site_id, "synced_count": result.get("synced_count", 0)}
    )
    return result


@router.post("/{ticket_id}/correct-type")
def correct_ticket_vehicle_type(
    ticket_id: int,
    payload: VehicleTypeCorrection,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Auditor"]))
):
    """Set the true vehicle type of a ticket's vehicle. Goes through the ticket's
    detection event when it has one, so the image is kept for training."""
    t = db.query(ParkingTicket).filter(ParkingTicket.id == ticket_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Parking ticket not found")
    ensure_site_access(current_user, t.site_id)
    event = (
        db.query(VehicleEvent)
        .filter(VehicleEvent.ticket_id == t.id)
        .order_by(VehicleEvent.timestamp.desc())
        .first()
    )
    try:
        if event:
            return correct_event_type(db, event, payload.vehicle_type, current_user)
        new_class = normalize_class(payload.vehicle_type)
        if not new_class:
            raise CorrectionError(f"Unknown vehicle type '{payload.vehicle_type}'")
    except CorrectionError as ex:
        raise HTTPException(status_code=400, detail=str(ex))

    # Ticket without a detection event (manual or PMS ticket): fix the ticket only.
    old_type, old_amount = t.vehicle_type, t.amount
    t.vehicle_type = new_class
    repriced = ticket_can_be_repriced(t)
    if repriced:
        t.amount = resolve_ticket_amount(db, t.site_id, new_class)
    db.commit()
    log_audit_event(
        db=db, action="VEHICLE_TYPE_CORRECTION", resource_type="ParkingTicket", resource_id=str(t.id),
        actor=current_user,
        details={"old_type": old_type, "new_type": new_class, "old_amount": old_amount, "amount": t.amount},
    )
    return {
        "event_id": None, "vehicle_class": new_class, "old_class": old_type, "changed": old_type != new_class,
        "training_image_saved": False,
        "ticket": {"id": t.id, "ticket_number": t.ticket_number, "old_type": old_type,
                    "old_amount": old_amount, "amount": t.amount, "repriced": repriced},
    }
