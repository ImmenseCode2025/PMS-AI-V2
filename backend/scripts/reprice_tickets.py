"""Recalculate the amount of AI-generated parking tickets from the synced site prices.

Use after tickets were issued with a wrong amount (e.g. the camera AI server ran outdated code).
Each ticket gets the price that was in effect for its site and vehicle type when it was created,
taken from site_price_logs (the history written by the pricing sync). A ticket created before
the first sync of its price gets the first known price.

Skipped, never changed:
  * tickets synced from the PMS (external_pms_ref set): the PMS owns those,
  * tickets marked Paid or Waived: their amount is what was actually collected,
  * tickets whose site / vehicle type has no synced price at all.

Dry run by default: prints what would change and writes nothing. Pass --apply to save.
Every changed ticket gets a note in reconciliation_notes, and one audit event lists all changes.

    cd "D:\\PMS AI V2\\backend"
    python scripts\\reprice_tickets.py --since 2026-12-01 --site 30
    python scripts\\reprice_tickets.py --since 2026-12-01 --site 30 --apply --reason "camera server ran old pricing code"
"""
import argparse
import bisect
import os
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.database import SessionLocal  # noqa: E402
from app.models.site_pricing import SitePriceLog  # noqa: E402
from app.models.ticket import ParkingTicket  # noqa: E402
from app.services.audit_service import log_audit_event  # noqa: E402
from app.services.site_pricing_service import _alias_map, normalize_vehicle_type  # noqa: E402

_EPSILON = 0.005
_PROTECTED_PAYMENT = {"paid", "waived"}


class PriceHistory:
    """Price of (site, vehicle type name) at any moment, rebuilt from site_price_logs."""

    def __init__(self, db, site_ids: Optional[List[int]]):
        q = db.query(SitePriceLog)
        if site_ids:
            q = q.filter(SitePriceLog.site_id.in_(site_ids))
        self._series: Dict[Tuple[int, str], List[Tuple[datetime, Optional[float]]]] = defaultdict(list)
        for log in q.order_by(SitePriceLog.changed_at.asc(), SitePriceLog.id.asc()).all():
            amount = None if log.change_type == "REMOVED" else log.new_amount
            self._series[(log.site_id, (log.vehicle_type_name or "").lower())].append((log.changed_at, amount))
        self._aliases = _alias_map()

    def _at(self, site_id: int, name: str, when: datetime) -> Tuple[Optional[float], str]:
        series = self._series.get((site_id, name))
        if not series:
            return None, "no synced price"
        idx = bisect.bisect_right([t for t, _ in series], when) - 1
        if idx < 0:
            first = series[0][1]
            return first, "first known price (ticket predates first sync)"
        amount = series[idx][1]
        if amount is None:
            return None, f"'{name}' was not offered at this site then"
        return amount, f"price since {series[idx][0]:%Y-%m-%d %H:%M} UTC"

    def price(self, site_id: int, vehicle_type: Optional[str], when: datetime) -> Tuple[Optional[float], str]:
        vt = normalize_vehicle_type(vehicle_type)
        candidates = [vt]
        alias = self._aliases.get(vt)
        if alias and alias != vt:
            candidates.append(alias)
        reason = "no synced price"
        for name in candidates:
            amount, reason = self._at(site_id, name, when)
            if amount is not None:
                return float(amount), f"{name}: {reason}"
        return None, reason


def _parse_date(value: str) -> datetime:
    try:
        return datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        raise argparse.ArgumentTypeError(f"expected YYYY-MM-DD, got {value!r}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--since", type=_parse_date, required=True, help="First creation date to check, YYYY-MM-DD (UTC)")
    parser.add_argument("--until", type=_parse_date, help="Last creation date to check, YYYY-MM-DD (UTC, inclusive)")
    parser.add_argument("--site", type=int, action="append", help="Site id; repeat for several. Default: all sites")
    parser.add_argument("--apply", action="store_true", help="Save the changes (default is a dry run)")
    parser.add_argument("--reason", help="Why the tickets are repriced; required with --apply (goes in the audit log)")
    args = parser.parse_args()

    if args.apply and not (args.reason or "").strip():
        parser.error("--apply needs --reason")

    db = SessionLocal()
    try:
        history = PriceHistory(db, args.site)

        q = db.query(ParkingTicket).filter(
            ParkingTicket.external_pms_ref.is_(None),
            ParkingTicket.created_at >= args.since,
        )
        if args.until:
            q = q.filter(ParkingTicket.created_at < args.until + timedelta(days=1))
        if args.site:
            q = q.filter(ParkingTicket.site_id.in_(args.site))
        tickets = q.order_by(ParkingTicket.id.asc()).all()

        changes, skipped = [], defaultdict(int)
        now = datetime.utcnow()
        for t in tickets:
            when = t.created_at or t.entry_time or now
            new_amount, source = history.price(t.site_id, t.vehicle_type, when)
            if new_amount is None:
                skipped["no synced price"] += 1
                print(f"  SKIP {t.ticket_number:<20} site {t.site_id} {t.vehicle_type!r}: {source}")
                continue
            old_amount = float(t.amount or 0)
            if abs(old_amount - new_amount) <= _EPSILON:
                skipped["already correct"] += 1
                continue
            if (t.payment_status or "").strip().lower() in _PROTECTED_PAYMENT:
                skipped[f"payment {t.payment_status}"] += 1
                print(f"  SKIP {t.ticket_number:<20} is {t.payment_status}: {old_amount:.2f} would be {new_amount:.2f}")
                continue

            changes.append({
                "ticket_number": t.ticket_number, "site_id": t.site_id, "vehicle_type": t.vehicle_type,
                "old_amount": old_amount, "new_amount": new_amount,
            })
            print(f"  {'FIX ' if args.apply else 'WOULD FIX'} {t.ticket_number:<20} site {t.site_id} "
                  f"{(t.vehicle_type or ''):<10} {old_amount:>8.2f} -> {new_amount:>8.2f}  ({source})")
            if args.apply:
                note = (f"Amount corrected {old_amount:.2f} -> {new_amount:.2f} PKR on {now:%Y-%m-%d %H:%M} UTC "
                        f"from synced site price ({args.reason.strip()}).")
                t.amount = new_amount
                t.reconciliation_notes = f"{t.reconciliation_notes}\n{note}" if t.reconciliation_notes else note

        print()
        print(f"Checked {len(tickets)} AI tickets; {len(changes)} {'repriced' if args.apply else 'to reprice'}.")
        for why, n in sorted(skipped.items()):
            print(f"  {n} skipped: {why}")

        if args.apply and changes:
            log_audit_event(
                db=db, action="TICKET_REPRICE", resource_type="ParkingTicket", resource_id=None,
                details={
                    "reason": args.reason.strip(),
                    "since": args.since.date().isoformat(),
                    "until": args.until.date().isoformat() if args.until else None,
                    "sites": args.site,
                    "count": len(changes),
                    "changes": changes,
                },
                commit=False,
            )
            db.commit()
            print("Saved.")
        elif not args.apply:
            print("Dry run: nothing saved. Add --apply --reason \"...\" to save.")
        return 0
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
