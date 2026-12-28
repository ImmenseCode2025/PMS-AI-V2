import logging
from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent

logger = logging.getLogger("reconciliation_service")

MATCH_WINDOW = timedelta(minutes=10)
# The response lists at most this many discrepancies; the counts always cover all of them.
# Sending every one (tens of thousands, several MB) made the Parking Tickets page hang.
MAX_LISTED_DISCREPANCIES = 200


class _TimeIndex:
    """Items sorted by time, so the +/- MATCH_WINDOW candidates are found by bisection
    instead of scanning every item for every lookup."""

    def __init__(self, items, time_of):
        # The original position breaks ties, so results match a first-come linear scan exactly.
        ordered = sorted(enumerate(items), key=lambda pair: time_of(pair[1]))
        self.items = [item for _, item in ordered]
        self.order = [position for position, _ in ordered]
        self.times = [time_of(item) for item in self.items]

    def within(self, moment):
        lo = bisect_left(self.times, moment - MATCH_WINDOW)
        hi = bisect_right(self.times, moment + MATCH_WINDOW)
        for i in range(lo, hi):
            yield self.order[i], self.items[i]


def run_ticket_reconciliation(
    db: Session,
    site_id: Optional[int] = None,
    persist: bool = True,
    site_ids: Optional[Iterable[int]] = None,
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
) -> Dict:
    """
    Reconciles AI VehicleEvents with ParkingTickets.

    Each ticket is paired with at most one event (and each event with at most one ticket),
    preferring an existing link, then the closest event in time within +/- 10 minutes.
    Cancelled tickets and negated events (vehicle turned back) are ignored.

    persist=False computes the same result without writing anything (used by the GET summary).
    site_ids, when given, restricts reconciliation to those sites (site-scoped callers, A.8.3);
    None means no restriction beyond site_id.
    start/end (naive UTC, end exclusive), when given, limit the check to tickets whose
    entry_time falls in that window. Tickets and events are read with MATCH_WINDOW of
    margin on each side so that pairs crossing an edge still match; only what lies
    inside the window is counted, reported or written. Without them every ticket
    ever recorded is read, which takes minutes on a large database.
    """
    scope = None if site_ids is None else (list(site_ids) or [-1])
    ticket_query = db.query(ParkingTicket).filter(ParkingTicket.ticket_status != "Cancelled")
    if site_id:
        ticket_query = ticket_query.filter(ParkingTicket.site_id == site_id)
    if scope is not None:
        ticket_query = ticket_query.filter(ParkingTicket.site_id.in_(scope))
    if start is not None:
        ticket_query = ticket_query.filter(ParkingTicket.entry_time >= start - MATCH_WINDOW)
    if end is not None:
        ticket_query = ticket_query.filter(ParkingTicket.entry_time < end + MATCH_WINDOW)
    tickets: List[ParkingTicket] = ticket_query.order_by(ParkingTicket.entry_time.asc()).all()

    # Events are by far the larger table: read only the columns matching needs, as plain
    # rows rather than full ORM objects. New links are written afterwards in one bulk update.
    event_query = db.query(
        VehicleEvent.id, VehicleEvent.site_id, VehicleEvent.camera_id, VehicleEvent.ticket_id,
        VehicleEvent.timestamp, VehicleEvent.direction, VehicleEvent.snapshot_url,
        VehicleEvent.event_code, VehicleEvent.vehicle_class,
    ).filter(VehicleEvent.negated_at.is_(None))
    if site_id:
        event_query = event_query.filter(VehicleEvent.site_id == site_id)
    if scope is not None:
        event_query = event_query.filter(VehicleEvent.site_id.in_(scope))
    if start is not None:
        event_query = event_query.filter(VehicleEvent.timestamp >= start - MATCH_WINDOW)
    if end is not None:
        event_query = event_query.filter(VehicleEvent.timestamp < end + MATCH_WINDOW)
    events = event_query.all()

    ticket_ids = {t.id for t in tickets}
    events_by_site: Dict[int, list] = defaultdict(list)
    linked_event: Dict[int, object] = {}
    for evt in events:
        if evt.timestamp is not None:
            events_by_site[evt.site_id].append(evt)
        if evt.ticket_id in ticket_ids and evt.ticket_id not in linked_event:
            linked_event[evt.ticket_id] = evt

    used_events = {evt.id for evt in linked_event.values()}
    pairs: Dict[int, object] = dict(linked_event)
    event_index = {site: _TimeIndex(rows, lambda e: e.timestamp) for site, rows in events_by_site.items()}

    # Pass 1: ticket -> closest free event at the same site (and entry camera, when known).
    for ticket in tickets:
        if ticket.id in pairs or ticket.entry_time is None:
            continue
        index = event_index.get(ticket.site_id)
        if index is None:
            continue
        best, best_key = None, None
        for position, evt in index.within(ticket.entry_time):
            if evt.id in used_events:
                continue
            if evt.ticket_id is not None and evt.ticket_id != ticket.id:
                continue
            if ticket.entry_camera_id and evt.camera_id != ticket.entry_camera_id:
                continue
            key = (abs(evt.timestamp - ticket.entry_time), position)
            if best_key is None or key < best_key:
                best, best_key = evt, key
        if best is not None:
            pairs[ticket.id] = best
            used_events.add(best.id)

    # Pass 2: free entry events -> closest still-unmatched ticket at the same site (any camera).
    unmatched_tickets_by_site: Dict[int, List[ParkingTicket]] = defaultdict(list)
    for ticket in tickets:
        if ticket.id not in pairs and ticket.entry_time is not None:
            unmatched_tickets_by_site[ticket.site_id].append(ticket)
    ticket_index = {
        site: _TimeIndex(rows, lambda t: t.entry_time) for site, rows in unmatched_tickets_by_site.items()
    }

    orphan_events = []
    # Only timed events take part; sort datetime-against-datetime (never datetime-against-int,
    # which would raise TypeError), with id as a stable tie-breaker.
    timed_events = [evt for evt in events if evt.timestamp is not None]
    for evt in sorted(timed_events, key=lambda e: (e.timestamp, e.id)):
        if evt.id in used_events or evt.ticket_id is not None:
            continue
        if (evt.direction or "").lower() != "forward":
            continue
        best, best_key = None, None
        index = ticket_index.get(evt.site_id)
        if index is not None:
            for position, ticket in index.within(evt.timestamp):
                if ticket.id in pairs:
                    continue
                key = (abs(evt.timestamp - ticket.entry_time), position)
                if best_key is None or key < best_key:
                    best, best_key = ticket, key
        if best is not None:
            pairs[best.id] = evt
            used_events.add(evt.id)
        else:
            orphan_events.append(evt)

    def in_window(moment) -> bool:
        if start is None and end is None:
            return True
        if moment is None:
            return False
        return (start is None or moment >= start) and (end is None or moment < end)

    # Margin tickets helped matching above; only tickets inside the window are reported.
    tickets = [t for t in tickets if in_window(t.entry_time)]

    stats = {
        "total_tickets": len(tickets),
        "matched": 0,
        "unmatched": 0,
        "review_required": 0,
        "discrepancy_count": 0,
        "discrepancies": [],
    }

    def add_discrepancy(item: Dict) -> None:
        stats["discrepancy_count"] += 1
        if len(stats["discrepancies"]) < MAX_LISTED_DISCREPANCIES:
            stats["discrepancies"].append(item)

    events_to_link: Dict[int, int] = {}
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
                    events_to_link[evt.id] = ticket.id
        else:
            stats["review_required"] += 1
            add_discrepancy({
                "ticket_number": ticket.ticket_number,
                "type": "ticket_without_event",
                "message": f"Ticket {ticket.ticket_number} recorded in PMS without verified AI camera vehicle crossing.",
            })
            if persist:
                ticket.ai_match_status = "Review Required"
                ticket.match_confidence = 0.20
                ticket.discrepancy_type = "ticket_without_event"

    # Events read only as margin (just outside the window) are not reported.
    orphan_events = [evt for evt in orphan_events if in_window(evt.timestamp)]
    for evt in orphan_events:
        stats["unmatched"] += 1
        add_discrepancy({
            "event_code": evt.event_code,
            "type": "event_without_ticket",
            "message": f"AI detected vehicle ({(evt.vehicle_class or 'vehicle').upper()}) entering at Camera #{evt.camera_id} with no matching ticket issued!",
        })

    if persist:
        if events_to_link:
            db.bulk_update_mappings(
                VehicleEvent, [{"id": eid, "ticket_id": tid} for eid, tid in events_to_link.items()]
            )
        db.commit()
    else:
        db.rollback()
    return stats
