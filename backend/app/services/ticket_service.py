import logging
import re
import time
import urllib.request
from datetime import datetime
from typing import Optional, List, Dict, Any
from sqlalchemy import func
from sqlalchemy.orm import Session
import pymysql
from pymysql.cursors import DictCursor

from ..config import settings, SNAPSHOTS_DIR
from ..models.ticket import ParkingTicket
from ..models.site import Site
from .pms_mysql_service import get_pms_mysql_connection
from .site_pricing_service import resolve_ticket_amount

logger = logging.getLogger("ticket_service")

DEFAULT_STARTING_INCREMENT = 149782

def capture_camera_snapshot(camera_id: int, label: str = "crossing") -> Optional[str]:
    """Attempts to capture and persist a live snapshot for a camera as evidence."""
    try:
        safe_label = re.sub(r"[^a-zA-Z0-9_\-]", "_", str(label))
        url = f"{settings.CAMERA_AI_SERVICE_URL}/stream/{camera_id}/frame"
        req = urllib.request.Request(url, headers={
            "User-Agent": "PMS-Backend",
            "X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN,
        })
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            if resp.status == 200:
                frame_bytes = resp.read()
                if frame_bytes:
                    filename = f"snap_tkt_{safe_label}_{int(time.time()*1000)}.jpg"
                    SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)
                    filepath = SNAPSHOTS_DIR / filename
                    with open(filepath, "wb") as f:
                        f.write(frame_bytes)
                    return f"/snapshots/{filename}"
    except Exception as ex:
        logger.debug("Could not auto-capture frame for camera %s: %s", camera_id, ex)
    return None

def generate_ticket_number(
    site_id: int,
    company_id: Optional[int] = None,
    year: Optional[str] = None,
    increment: Optional[int] = None,
    db: Optional[Session] = None
) -> str:
    """
    Generates a ticket number matching authoritative specification:
    Format: AI{company_id}S{site_id}Y{year}{increment}
    Example: AI7S30Y26149782
      - 7 is company id
      - 30 is site id
      - 26 is the 2-digit year (2026)
      - 149782 is the increment number
    """
    # 1. Determine company_id
    if company_id is None:
        if db is not None:
            site = db.query(Site).filter(Site.id == site_id).first()
            company_id = getattr(site, "company_id", None) or 7
        else:
            company_id = 7

    # 2. Determine 2-digit year
    if year is None:
        year = datetime.utcnow().strftime("%y") # e.g. "26"

    # 3. Determine increment number
    if increment is None:
        prefix = f"AI{company_id}S{site_id}Y{year}"
        max_num = None

        # Check local database for highest increment
        if db is not None:
            # Highest numeric suffix = longest number, then lexicographically
            # largest. Fetch only the top rows instead of every ticket ever
            # issued for this site/year (that full scan slowed down each new
            # crossing as the ticket table grew).
            matching_tickets = db.query(ParkingTicket.ticket_number).filter(
                ParkingTicket.ticket_number.like(f"{prefix}%")
            ).order_by(
                func.length(ParkingTicket.ticket_number).desc(),
                ParkingTicket.ticket_number.desc(),
            ).limit(20).all()

            for (t_num,) in matching_tickets:
                suffix = t_num[len(prefix):]
                if suffix.isdigit():
                    val = int(suffix)
                    if max_num is None or val > max_num:
                        max_num = val

        # If not found in local DB, check authoritative MySQL pms.parking_token
        if max_num is None:
            pms_prefix = f"{company_id}S{site_id}Y{year}"
            conn = get_pms_mysql_connection()
            if conn:
                try:
                    with conn.cursor() as cur:
                        cur.execute(
                            "SELECT tokenNumber FROM parking_token WHERE site = %s AND tokenNumber LIKE %s ORDER BY id DESC LIMIT 50",
                            (site_id, f"{pms_prefix}%")
                        )
                        rows = cur.fetchall()
                        for r in rows:
                            tok = r.get("tokenNumber") or ""
                            suffix = tok[len(pms_prefix):]
                            if suffix.isdigit():
                                val = int(suffix)
                                if max_num is None or val > max_num:
                                    max_num = val
                except Exception as ex:
                    logger.warning(f"Error checking MySQL for max token: {ex}")
                finally:
                    conn.close()

        if max_num is not None:
            increment = max_num + 1
        else:
            increment = DEFAULT_STARTING_INCREMENT

    return f"AI{company_id}S{site_id}Y{year}{increment}"


def create_ai_ticket(
    db: Session,
    site_id: int,
    vehicle_registration: Optional[str] = None,
    vehicle_type: str = "car",
    amount: Optional[float] = None,
    payment_status: str = "Paid",
    ticket_status: str = "Active",
    entry_camera_id: Optional[int] = None,
    exit_camera_id: Optional[int] = None,
    custom_increment: Optional[int] = None,
    company_id: Optional[int] = None,
    snapshot_url: Optional[str] = None,
    commit: bool = True
) -> ParkingTicket:
    """Creates and persists an AI Parking Ticket adhering to AI{company}S{site}Y{year}{increment} format.

    When amount is not given, it is taken from the site's synced price for the vehicle type.
    """
    attempts = 0
    if amount is None:
        amount = resolve_ticket_amount(db, site_id, vehicle_type)
    ticket = None
    site = db.query(Site).filter(Site.id == site_id).first()
    if site is None:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail=f"Site #{site_id} not found")
    comp_id = company_id or (getattr(site, "company_id", None) or 7)

    saved = False
    while attempts < 10:
        attempts += 1
        ticket_num = generate_ticket_number(
            site_id=site_id,
            company_id=comp_id,
            increment=custom_increment,
            db=db
        )

        existing = db.query(ParkingTicket).filter(ParkingTicket.ticket_number == ticket_num).first()
        if existing:
            if custom_increment is not None:
                from fastapi import HTTPException
                raise HTTPException(status_code=400, detail=f"Ticket '{ticket_num}' already exists in database")
            continue

        # If no snapshot_url was explicitly passed, attempt to auto-capture camera evidence
        actual_snapshot_url = snapshot_url
        if not actual_snapshot_url and (entry_camera_id or exit_camera_id):
            cam_id = entry_camera_id or exit_camera_id
            actual_snapshot_url = capture_camera_snapshot(cam_id, label=ticket_num)

        ticket = ParkingTicket(
            ticket_number=ticket_num,
            site_id=site_id,
            company_id=comp_id,
            entry_camera_id=entry_camera_id,
            exit_camera_id=exit_camera_id,
            vehicle_registration=vehicle_registration,
            vehicle_type=vehicle_type,
            entry_time=datetime.utcnow(),
            duration_minutes=0,
            amount=amount,
            payment_status=payment_status,
            ticket_status=ticket_status,
            ai_match_status="Matched",
            match_confidence=0.95,
            snapshot_url=actual_snapshot_url,
            created_at=datetime.utcnow()
        )

        db.add(ticket)
        try:
            if commit:
                db.commit()
                db.refresh(ticket)
            else:
                db.flush()
            saved = True
            break
        except Exception as ex:
            db.rollback()
            msg = str(ex)
            if ("Duplicate entry" in msg or "UNIQUE constraint" in msg) and custom_increment is None:
                continue
            raise

    if not saved:
        raise RuntimeError(f"Could not allocate a unique ticket number for site #{site_id} after {attempts} attempts")

    logger.info(f"Generated AI Ticket: {ticket.ticket_number} for Site #{site_id} (Vehicle: {ticket.vehicle_registration}) [Snapshot: {ticket.snapshot_url}]")
    return ticket


def sync_pms_tokens(db: Session, site_id: Optional[int] = None, limit: int = 50) -> Dict[str, Any]:
    """
    Synchronizes tokens from MySQL pms.parking_token into local parking_tickets,
    prefixing them with 'AI' if generated/managed by AI or linking them.
    """
    conn = get_pms_mysql_connection()
    if not conn:
        return {"status": "Error", "message": "Could not connect to MySQL PMS database", "synced_count": 0}

    synced = 0
    try:
        with conn.cursor() as cur:
            if site_id:
                query = """
                    SELECT id, tokenNumber, checkInDateTime, checkOutDateTime, site, status, carNo, isExited
                    FROM parking_token
                    WHERE site = %s
                    ORDER BY id DESC
                    LIMIT %s
                """
                cur.execute(query, (site_id, limit))
            else:
                query = """
                    SELECT id, tokenNumber, checkInDateTime, checkOutDateTime, site, status, carNo, isExited
                    FROM parking_token
                    ORDER BY id DESC
                    LIMIT %s
                """
                cur.execute(query, (limit,))

            rows = cur.fetchall()

            for r in rows:
                pms_tok = r.get("tokenNumber") or ""
                if not pms_tok:
                    continue

                target_site_id = r.get("site") or 30

                # Existing rows are matched ONLY by their PMS reference. AI-generated
                # tickets (AI{c}S{s}Y{yy}{n}) can continue the PMS token sequence, so
                # "AI" + PMS token may name an unrelated AI ticket; matching on
                # ticket_number would overwrite it and drop the PMS token.
                existing = db.query(ParkingTicket).filter(
                    ParkingTicket.external_pms_ref == pms_tok
                ).first()

                is_active = str(r.get("status")).lower() == "active" and not r.get("isExited")
                ticket_status = "Active" if is_active else "Closed"

                if not existing:
                    # AI ticket format: prefix 'AI' to token number, e.g. 7S30Y26149782 -> AI7S30Y26149782.
                    # If that number already belongs to another ticket, fall back to the raw PMS token.
                    ticket_num = None
                    for candidate in (f"AI{pms_tok}" if not pms_tok.startswith("AI") else pms_tok, pms_tok):
                        taken = db.query(ParkingTicket.id).filter(ParkingTicket.ticket_number == candidate).first()
                        if not taken:
                            ticket_num = candidate
                            break
                    if ticket_num is None:
                        logger.warning(
                            "Skipping PMS token %s: ticket numbers AI%s and %s already belong to other tickets",
                            pms_tok, pms_tok, pms_tok,
                        )
                        continue
                    new_tkt = ParkingTicket(
                        ticket_number=ticket_num,
                        site_id=target_site_id,
                        company_id=7,
                        vehicle_registration=r.get("carNo") or "REG-PMS",
                        vehicle_type="car",
                        entry_time=r.get("checkInDateTime") or datetime.utcnow(),
                        exit_time=r.get("checkOutDateTime"),
                        duration_minutes=30,
                        amount=resolve_ticket_amount(db, target_site_id, "car"),
                        payment_status="Paid",
                        ticket_status=ticket_status,
                        ai_match_status="Matched",
                        match_confidence=0.95,
                        external_pms_ref=pms_tok
                    )
                    db.add(new_tkt)
                    synced += 1
                else:
                    # Never rename an existing ticket; only refresh PMS-owned state.
                    existing.ticket_status = ticket_status
                    if r.get("carNo"):
                        existing.vehicle_registration = r["carNo"]

            db.commit()
            logger.info(f"Synchronized {synced} tokens from MySQL pms.parking_token")
            return {
                "status": "Success",
                "synced_count": synced,
                "message": f"Successfully synchronized {synced} tickets from PMS parking_token."
            }
    except Exception as ex:
        db.rollback()
        logger.error(f"Error during PMS token sync: {ex}")
        return {"status": "Error", "message": str(ex), "synced_count": 0}
    finally:
        conn.close()
