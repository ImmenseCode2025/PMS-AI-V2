import logging
from collections import defaultdict
from datetime import timedelta
from typing import Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent

logger = logging.getLogger("reconciliation_service")

MATCH_WINDOW = timedelta(minutes=10)


def run_ticket_reconciliation(
    db: Session,
    site_id: Optional[int] = None,
    persist: bool = True,
    site_ids: Optional[Iterable[int]] = None,
) -> Dict:
    """
    Reconciles AI VehicleEvents with ParkingTickets.

    Each ticket is paired with at most one event (and each event with at most one ticket),
    preferring an existing link, then the closest event in time within +/- 10 minutes.
    Cancelled tickets and negated events (vehicle turned back) are ignored.

    persist=False computes the same result without writing anything (used by the GET summary).
    site_ids, when given, restricts reconciliation to those sites (site-scoped callers, A.8.3);
    None means no restriction beyond site_id.
    """
    scope = None if site_ids is None else (list(site_ids) or [-1])
    ticket_query = db.query(ParkingTicket).filter(ParkingTicket.ticket_status != "Cancelled")
    if site_id:
        ticket_query = ticket_query.filter(ParkingTicket.site_id == site_id)
    if scope is not None:
        ticket_query = ticket_query.filter(ParkingTicket.site_id.in_(scope))
    tickets: List[ParkingTicket] = ticket_query.order_by(ParkingTicket.entry_time.asc()).all()

    event_query = db.query(VehicleEvent).filter(VehicleEvent.negated_at.is_(None))
    if site_id:
        event_query = event_query.filter(VehicleEvent.site_id == site_id)
    if scope is not None:
        event_query = event_query.filter(VehicleEvent.site_id.in_(scope))
    events: List[VehicleEvent] = event_query.all()

    ticket_ids = {t.id for t in tickets}
    events_by_site: Dict[int, List[VehicleEvent]] = defaultdict(list)
    linked_event: Dict[int, VehicleEvent] = {}
    for evt in events:
        events_by_site[evt.site_id].append(evt)
        if evt.ticket_id in ticket_ids and evt.ticket_id not in linked_event:
            linked_event[evt.ticket_id] = evt

    used_events = {evt.id for evt in linked_event.values()}
    pairs: Dict[int, VehicleEvent] = dict(linked_event)

    # Pass 1: ticket -> closest free event at the same site (and entry camera, when known).
    for ticket in tickets:
        if ticket.id in pairs or ticket.entry_time is None:
            continue
        best, best_gap = None, None
        for evt in events_by_site.get(ticket.site_id, []):
            if evt.id in used_events or evt.timestamp is None:
                continue
            if evt.ticket_id is not None and evt.ticket_id != ticket.id:
                continue
            if ticket.entry_camera_id and evt.camera_id != ticket.entry_camera_id:
                continue
            gap = abs(evt.timestamp - ticket.entry_time)
            if gap <= MATCH_WINDOW and (best_gap is None or gap < best_gap):
                best, best_gap = evt, gap
        if best is not None:
            pairs[ticket.id] = best
            used_events.add(best.id)

    # Pass 2: free entry events -> closest still-unmatched ticket at the same site (any camera).
    unmatched_tickets_by_site: Dict[int, List[ParkingTicket]] = defaultdict(list)
    for ticket in tickets:
        if ticket.id not in pairs and ticket.entry_time is not None:
            unmatched_tickets_by_site[ticket.site_id].append(ticket)

    orphan_events: List[VehicleEvent] = []
    for evt in sorted(events, key=lambda e: e.timestamp or e.id):
        if evt.id in used_events or evt.ticket_id is not None or evt.timestamp is None:
            continue
        if (evt.direction or "").lower() != "forward":
            continue
        best, best_gap = None, None
        for ticket in unmatched_tickets_by_site.get(evt.site_id, []):
            if ticket.id in pairs:
                continue
            gap = abs(evt.timestamp - ticket.entry_time)
            if gap <= MATCH_WINDOW and (best_gap is None or gap < best_gap):
                best, best_gap = ticket, gap
        if best is not None:
            pairs[best.id] = evt
            used_events.add(evt.id)
        else:
            orphan_events.append(evt)

    stats = {
        "total_tickets": len(tickets),
        "matched": 0,
        "unmatched": 0,
        "review_required": 0,
        "discrepancies": [],
    }

    for ticket in tickets:
        evt = pairs.get(ticket.id)
        if evt is not None:
            stats["matched"] += 1
            if persist:
                ticket.ai_match_status = "Matched"
                ticket.match_confidence = 0.94
                ticket.discrepancy_type = None
                if evt.snapshot_url and not ticket.snapshot_url:
                    ticket.snapshot_url = evt.snapshot_url
                if evt.ticket_id is None:
                    evt.ticket_id = ticket.id
        else:
            stats["review_required"] += 1
            stats["discrepancies"].append({
                "ticket_number": ticket.ticket_number,
                "type": "ticket_without_event",
                "message": f"Ticket {ticket.ticket_number} recorded in PMS without verified AI camera vehicle crossing.",
            })
            if persist:
                ticket.ai_match_status = "Review Required"
                ticket.match_confidence = 0.20
                ticket.discrepancy_type = "ticket_without_event"

    for evt in orphan_events:
        stats["unmatched"] += 1
        stats["discrepancies"].append({
            "event_code": evt.event_code,
            "type": "event_without_ticket",
            "message": f"AI detected vehicle ({(evt.vehicle_class or 'vehicle').upper()}) entering at Camera #{evt.camera_id} with no matching ticket issued!",
        })

    if persist:
        db.commit()
    else:
        db.rollback()
    return stats
