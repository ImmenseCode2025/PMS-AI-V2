"""Manual vehicle-type corrections, kept as labelled training examples.

When an operator corrects (or confirms) the vehicle type of a counted vehicle:
  - the event's vehicle_class and review status are updated;
  - its ticket gets the new type and, while it is still unpaid and has not come
    from or gone to the PMS, the new type's price;
  - the vehicle image is filed under data/training/<class>/ and a line is
    appended to data/training/labels.jsonl (the last line for an event wins).

The image is the clean crop the camera worker saved at count time
(data/crops/<event_code>.jpg). Events counted before crops were saved only have
the annotated snapshot; the manifest records it so a box can be recovered later.
"""
import json
import logging
import shutil
from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from ..config import CROPS_DIR, SNAPSHOTS_DIR, TRAINING_DIR
from ..models.ticket import ParkingTicket
from ..models.user import User
from ..models.vehicle_event import VehicleEvent
from ..vehicle_classes import VEHICLE_CLASSES, normalize_class
from .audit_service import log_audit_event
from .site_pricing_service import resolve_ticket_amount

logger = logging.getLogger(__name__)


class CorrectionError(ValueError):
    pass


def ticket_can_be_repriced(ticket: ParkingTicket) -> bool:
    """Only AI tickets nobody has paid or synced yet may change amount."""
    return (
        (ticket.payment_status or "").lower() != "paid"
        and not ticket.external_pms_ref
        and (ticket.ticket_status or "").lower() != "cancelled"
    )


def _file_training_example(event: VehicleEvent, vehicle_class: str, actor: User) -> Optional[str]:
    crop = CROPS_DIR / f"{event.event_code}.jpg"
    image = None
    try:
        if crop.is_file():
            # One file per event: drop copies filed under an earlier label.
            for old in TRAINING_DIR.glob(f"*/{event.event_code}.jpg"):
                old.unlink()
            dest_dir = TRAINING_DIR / vehicle_class
            dest_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(crop, dest_dir / crop.name)
            image = f"{vehicle_class}/{crop.name}"
        snapshot = None
        if event.snapshot_url:
            path = SNAPSHOTS_DIR / event.snapshot_url.rsplit("/", 1)[-1]
            snapshot = str(path) if path.is_file() else None
        TRAINING_DIR.mkdir(parents=True, exist_ok=True)
        with open(TRAINING_DIR / "labels.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({
                "event_code": event.event_code,
                "camera_id": event.camera_id,
                "label": vehicle_class,
                "previous": event.vehicle_class,
                "crop": image,
                "snapshot": snapshot,
                "labelled_by": actor.full_name,
                "labelled_at": datetime.utcnow().isoformat(),
            }) + "\n")
    except OSError:
        logger.exception("Could not file training example for %s", event.event_code)
    return image


def correct_event_type(db: Session, event: VehicleEvent, vehicle_type: str, actor: User) -> dict:
    new_class = normalize_class(vehicle_type)
    if not new_class:
        raise CorrectionError(f"Unknown vehicle type '{vehicle_type}'")

    old_class = event.vehicle_class
    image = _file_training_example(event, new_class, actor)
    changed = (old_class or "").lower() != new_class
    label = VEHICLE_CLASSES[new_class]["label"]

    event.vehicle_class = new_class
    if changed or event.review_status != "Incorrect Classification":
        event.review_status = "Incorrect Classification" if changed else "Reviewed"
    note = f"Vehicle type {'corrected ' + str(old_class) + ' -> ' + new_class if changed else 'confirmed as ' + new_class}."
    event.review_notes = note if not event.review_notes else f"{event.review_notes}\n{note}"
    event.reviewed_by_id = actor.id
    event.reviewed_by_name = actor.full_name
    event.reviewed_at = datetime.utcnow()

    ticket = db.query(ParkingTicket).filter(ParkingTicket.id == event.ticket_id).first() if event.ticket_id else None
    ticket_result = None
    if ticket:
        old_type, old_amount = ticket.vehicle_type, ticket.amount
        ticket.vehicle_type = new_class
        repriced = ticket_can_be_repriced(ticket)
        if repriced:
            ticket.amount = resolve_ticket_amount(db, ticket.site_id, new_class)
        if changed or ticket.amount != old_amount:
            msg = (f"Vehicle type corrected {old_type} -> {new_class} by {actor.full_name}; "
                   + (f"amount {old_amount:g} -> {ticket.amount:g}." if repriced
                      else "amount kept (ticket paid, synced or cancelled)."))
            ticket.reconciliation_notes = msg if not ticket.reconciliation_notes else f"{ticket.reconciliation_notes}\n{msg}"
        ticket_result = {
            "id": ticket.id, "ticket_number": ticket.ticket_number,
            "old_type": old_type, "old_amount": old_amount, "amount": ticket.amount, "repriced": repriced,
        }

    db.commit()
    log_audit_event(
        db=db,
        action="VEHICLE_TYPE_CORRECTION",
        resource_type="VehicleEvent",
        resource_id=str(event.id),
        actor=actor,
        details={"event_code": event.event_code, "old_class": old_class, "new_class": new_class,
                 "training_image": image, "ticket": ticket_result},
    )
    return {
        "event_id": event.id,
        "event_code": event.event_code,
        "old_class": old_class,
        "vehicle_class": new_class,
        "label": label,
        "changed": changed,
        "training_image_saved": bool(image),
        "ticket": ticket_result,
    }
