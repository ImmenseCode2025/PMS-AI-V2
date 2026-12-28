import threading
import time as time_module
from datetime import date, datetime, time, timedelta, timezone
from typing import Dict, Optional, Tuple
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models.site import Site
from ..models.user import User
from ..services.auth_service import get_current_user, require_role, ensure_site_access, get_user_site_ids
from ..services.reconciliation_service import run_ticket_reconciliation
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="/reconciliation", tags=["AI Ticket Reconciliation"])

# A check reads every ticket and event in its date range. Over the whole history that
# took 6-12 minutes, and each page load or vehicle correction started another one,
# until every database connection was taken and the rest of the site answered 503.
# So: a check covers a date range (default: today), only one runs at a time, and the
# page's read-only summary is cached for a short while.
MAX_RANGE_DAYS = 366
SUMMARY_CACHE_SECONDS = 120
_run_lock = threading.Lock()
_cache_lock = threading.Lock()
_summary_cache: Dict[Tuple, Tuple[float, dict]] = {}


def _site_timezone(db: Session, site_id: Optional[int]) -> ZoneInfo:
    name = "Asia/Karachi"
    if site_id:
        site = db.query(Site).filter(Site.id == site_id).first()
        if site and site.time_zone:
            name = site.time_zone
    try:
        return ZoneInfo(name)
    except Exception:
        return ZoneInfo("Asia/Karachi")


def _utc_window(db: Session, site_id: Optional[int], start_date: Optional[date],
                end_date: Optional[date]) -> Tuple[date, date, datetime, datetime]:
    """Local dates (both inclusive; default today) -> naive UTC [start, end)."""
    tz = _site_timezone(db, site_id)
    today = datetime.now(tz).date()
    start_date = start_date or end_date or today
    end_date = end_date or start_date
    if start_date > end_date:
        raise HTTPException(status_code=422, detail="Start date must be on or before end date")
    if (end_date - start_date).days >= MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail=f"Choose a range of at most {MAX_RANGE_DAYS} days")
    start = datetime.combine(start_date, time.min, tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
    end = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
    return start_date, end_date, start, end


def _with_range(result: dict, start_date: date, end_date: date, **extra) -> dict:
    return {**result, "start_date": start_date.isoformat(), "end_date": end_date.isoformat(), **extra}


@router.get("")
def get_reconciliation_summary(
    site_id: Optional[int] = Query(None),
    start_date: Optional[date] = Query(None, description="Local date, inclusive; default today"),
    end_date: Optional[date] = Query(None, description="Local date, inclusive; default start_date"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Read-only preview; only POST /run writes match results.
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    site_ids = get_user_site_ids(current_user)
    start_date, end_date, start, end = _utc_window(db, site_id, start_date, end_date)
    key = (site_id, None if site_ids is None else tuple(sorted(site_ids)), start_date, end_date)

    with _cache_lock:
        cached = _summary_cache.get(key)
    if cached and time_module.monotonic() - cached[0] < SUMMARY_CACHE_SECONDS:
        return _with_range(cached[1], start_date, end_date, cached=True)

    if not _run_lock.acquire(blocking=False):
        # Another check is running: answer at once instead of queueing behind it.
        db.rollback()
        if cached:
            return _with_range(cached[1], start_date, end_date, cached=True, busy=True)
        return _with_range({"total_tickets": 0, "matched": 0, "unmatched": 0, "review_required": 0,
                            "discrepancy_count": 0, "discrepancies": []},
                           start_date, end_date, busy=True)
    try:
        result = run_ticket_reconciliation(db, site_id, persist=False, site_ids=site_ids, start=start, end=end)
    finally:
        _run_lock.release()
    with _cache_lock:
        _summary_cache[key] = (time_module.monotonic(), result)
        if len(_summary_cache) > 200:
            oldest = min(_summary_cache, key=lambda k: _summary_cache[k][0])
            _summary_cache.pop(oldest, None)
    return _with_range(result, start_date, end_date)


@router.post("/run")
def trigger_reconciliation(
    site_id: Optional[int] = Query(None),
    start_date: Optional[date] = Query(None, description="Local date, inclusive; default today"),
    end_date: Optional[date] = Query(None, description="Local date, inclusive; default start_date"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"])),
):
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    start_date, end_date, start, end = _utc_window(db, site_id, start_date, end_date)
    if not _run_lock.acquire(blocking=False):
        db.rollback()
        raise HTTPException(status_code=409, detail="An AI check is already running. Please try again in a moment.")
    try:
        result = run_ticket_reconciliation(db, site_id, site_ids=get_user_site_ids(current_user), start=start, end=end)
    finally:
        _run_lock.release()
    with _cache_lock:
        _summary_cache.clear()
    log_audit_event(
        db=db,
        action="TICKET_RECONCILIATION_RUN",
        resource_type="ParkingTicket",
        actor=current_user,
        details={"matched": result["matched"], "review_required": result["review_required"],
                 "start_date": start_date.isoformat(), "end_date": end_date.isoformat()}
    )
    return {
        "status": "Success",
        "message": f"Reconciliation completed for {start_date.isoformat()} to {end_date.isoformat()}: "
                   f"{result['matched']} matched, {result['review_required']} flagged for review.",
        "results": _with_range(result, start_date, end_date),
    }
