import logging
from typing import List, Dict, Optional
import pymysql
from pymysql.cursors import DictCursor
from sqlalchemy.orm import Session
from datetime import datetime

from ..config import settings
from ..models.site import Site
from ..models.camera import Camera
from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent

logger = logging.getLogger("pms_mysql_service")

def get_pms_mysql_connection():
    """Establishes connection to authoritative MySQL PMS database."""
    try:
        return pymysql.connect(
            host=settings.MYSQL_PMS_HOST,
            port=settings.MYSQL_PMS_PORT,
            user=settings.MYSQL_PMS_USER,
            password=settings.MYSQL_PMS_PASSWORD,
            database=settings.MYSQL_PMS_DATABASE,
            cursorclass=DictCursor,
            connect_timeout=3
        )
    except Exception as e:
        logger.warning(f"Could not connect to MySQL PMS database: {e}")
        return None

def fetch_pms_companies() -> List[Dict]:
    """
    Fetches official companies from MySQL pms.company table.
    """
    conn = get_pms_mysql_connection()
    if not conn:
        return [
            {"id": 7, "name": "KMC Karachi", "shortCode": "KMC", "status": "active"},
            {"id": 5, "name": "AJCL", "shortCode": "AJCL", "status": "active"},
            {"id": 1, "name": "CDA", "shortCode": "CDA", "status": "active"},
            {"id": 8, "name": "Testing", "shortCode": "TT", "status": "active"},
            {"id": 9, "name": "abcdefghi", "shortCode": "ABCD", "status": "active"}
        ]
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT id, name, shortCode, status FROM company ORDER BY id ASC")
            rows = cursor.fetchall()
            return rows if rows else [
                {"id": 7, "name": "KMC Karachi", "shortCode": "KMC", "status": "active"},
                {"id": 5, "name": "AJCL", "shortCode": "AJCL", "status": "active"},
                {"id": 1, "name": "CDA", "shortCode": "CDA", "status": "active"}
            ]
    except Exception as e:
        logger.error(f"Error querying pms.company: {e}")
        return [
            {"id": 7, "name": "KMC Karachi", "shortCode": "KMC", "status": "active"},
            {"id": 5, "name": "AJCL", "shortCode": "AJCL", "status": "active"},
            {"id": 1, "name": "CDA", "shortCode": "CDA", "status": "active"}
        ]
    finally:
        conn.close()

def fetch_pms_parking_sites() -> List[Dict]:
    """
    Fetches official parking sites from MySQL pms.parking_site
    joined with pms.address table.
    """
    conn = get_pms_mysql_connection()
    if not conn:
        return []
    
    try:
        with conn.cursor() as cursor:
            query = """
                SELECT 
                    ps.id,
                    ps.name,
                    ps.sgi AS code,
                    ps.status,
                    ps.area,
                    ps.unitOfMeasure,
                    ps.company AS company_id,
                    ps.isValetParkingAvailable,
                    ps.collectionPoint,
                    ps.creationDateTime AS created_at,
                    ps.updatedAt AS updated_at,
                    COALESCE(a.name, 'Clifton Commercial Zone') AS address,
                    COALESCE(a.city, 'Karachi') AS city,
                    COALESCE(a.latitude, 24.8138) AS latitude,
                    COALESCE(a.longitude, 67.0305) AS longitude
                FROM parking_site ps
                LEFT JOIN address a ON ps.address = a.id
                ORDER BY ps.id ASC
            """
            cursor.execute(query)
            rows = cursor.fetchall()
            return rows
    except Exception as e:
        logger.error(f"Error querying pms.parking_site: {e}")
        return []
    finally:
        conn.close()

# Notes written on sites that mirror PMS parking_site rows (by this sync, by
# auto-registration, or by the demo seed in seed_data.py).
PMS_OWNED_NOTE_PREFIXES = (
    "Synced from authoritative PMS",
    "Auto-registered from PMS",
    "Authoritative PMS parking site",
)

# Codes of the original demo seed sites that lived at ids 1, 2, 3 before the
# seed moved to the real PMS ids (30, 31, 35 / KMCPS16, KMCPS17, KMCPS3 in
# seed_data.py). Only sites carrying one of these codes may be remapped and
# deleted; a site created locally (POST /sites) never matches.
LEGACY_DEMO_SITE_CODES = {
    1: {"SITE-KHI-01", "KMCPS16"},
    2: {"SITE-LHR-01", "KMCPS17"},
    3: {"SITE-ISB-01", "KMCPS3"},
}


def _is_pms_owned(site: Site, pms_code: Optional[str]) -> bool:
    if pms_code and site.code == pms_code:
        return True
    notes = site.notes or ""
    return notes.startswith(PMS_OWNED_NOTE_PREFIXES)


def sync_pms_sites_to_local_db(db: Session) -> List[Site]:
    """
    Synchronizes sites in the local database with official pms.parking_site data.
    Ensures camera assignments, tickets, and events map to authentic site IDs (30, 31, 35).

    Only PMS-owned local sites are updated; a locally created site whose id clashes
    with a PMS id is left untouched (the PMS row is skipped with a warning).
    """
    pms_sites = fetch_pms_parking_sites()
    if not pms_sites:
        logger.info("No MySQL pms.parking_site records found or connection failed; keeping existing sites.")
        return db.query(Site).all()

    synced_sites = []
    pms_site_ids = [s["id"] for s in pms_sites]
    synced_ids = set()

    # Map legacy site IDs (1, 2, 3) to new PMS authentic site IDs if needed
    legacy_map = {1: 30, 2: 31, 3: 35}
    legacy_demo_ids = set()   # demo seed sites at 1/2/3: remap their rows, then delete them
    orphan_ids = set()        # no site row at 1/2/3 (e.g. demo events seeded at site 1): remap only
    for old_id in legacy_map:
        if old_id in pms_site_ids:
            continue
        legacy = db.query(Site).filter(Site.id == old_id).first()
        if legacy is None:
            orphan_ids.add(old_id)
            continue
        if legacy.code in LEGACY_DEMO_SITE_CODES.get(old_id, set()):
            legacy_demo_ids.add(old_id)
        else:
            logger.info("Site #%s (%s) is not a legacy demo site; leaving it in place", old_id, legacy.code)

    for ps in pms_sites:
        site_id = ps["id"]
        status_val = "Active" if str(ps["status"]).lower() == "active" else "Inactive"
        code = ps["code"] or f"SITE-{site_id}"

        # Derive realistic parking capacity from area or default
        area = float(ps.get("area") or 500.0)
        total_capacity = int(area) if area >= 50 else int(area * 10)
        if total_capacity <= 0:
            total_capacity = 500

        city = ps.get("city") or "Karachi"
        existing = db.query(Site).filter(Site.id == site_id).first()
        if existing and not _is_pms_owned(existing, ps["code"]):
            logger.warning(
                "PMS parking_site %s (%s) clashes with locally created site #%s (%s); skipping PMS row",
                site_id, ps["code"], existing.id, existing.code,
            )
            continue
        code_owner = db.query(Site).filter(Site.code == code, Site.id != site_id).first()
        if code_owner is not None and code_owner.id in legacy_demo_ids and legacy_map[code_owner.id] == site_id:
            # The demo seed site that is being migrated to this PMS id holds the code; free it.
            code_owner.code = f"{code_owner.code}-LEGACY-{code_owner.id}"
            db.flush()
            code_owner = None
        if code_owner is not None:
            logger.warning(
                "PMS parking_site %s code %s is already used by local site #%s; skipping PMS row",
                site_id, code, code_owner.id,
            )
            continue
        if existing:
            existing.code = code
            existing.name = ps["name"]
            existing.address = ps["address"]
            existing.city = "Karachi" if "karachi" in city.lower() else city
            existing.latitude = ps["latitude"]
            existing.longitude = ps["longitude"]
            existing.status = status_val
            existing.total_capacity = total_capacity
            existing.company_id = int(ps.get("company_id") or 7)
            synced_sites.append(existing)
        else:
            new_site = Site(
                id=site_id,
                code=code,
                name=ps["name"],
                address=ps["address"],
                city="Karachi" if "karachi" in city.lower() else city,
                latitude=ps["latitude"],
                longitude=ps["longitude"],
                site_manager_name="KMC Parking Control",
                time_zone="Asia/Karachi",
                operating_hours="24/7 (Mon - Sun)",
                status=status_val,
                total_capacity=total_capacity,
                company_id=int(ps.get("company_id") or 7),
                notes=f"Synced from authoritative PMS parking_site (SGI: {ps['code']})"
            )
            db.add(new_site)
            synced_sites.append(new_site)
        synced_ids.add(site_id)

    db.commit()

    # Reassign cameras, tickets, and events from the legacy demo seed sites (1, 2, 3)
    # - or from those ids when no site row exists (orphaned demo rows) - to the real
    # PMS site IDs (30, 31, 35), then remove the demo sites. Sites at ids 1/2/3 that
    # are not the original demo seed (e.g. created via POST /sites) are never touched.
    for old_id, new_id in legacy_map.items():
        if old_id not in (legacy_demo_ids | orphan_ids) or new_id not in synced_ids:
            continue
        db.query(Camera).filter(Camera.site_id == old_id).update({Camera.site_id: new_id}, synchronize_session=False)
        db.query(ParkingTicket).filter(ParkingTicket.site_id == old_id).update({ParkingTicket.site_id: new_id}, synchronize_session=False)
        db.query(VehicleEvent).filter(VehicleEvent.site_id == old_id).update({VehicleEvent.site_id: new_id}, synchronize_session=False)
        if old_id in legacy_demo_ids:
            db.query(Site).filter(Site.id == old_id).delete(synchronize_session=False)
        logger.info("Migrated legacy demo site #%s to PMS site #%s", old_id, new_id)

    db.commit()
    logger.info(f"Successfully synchronized {len(synced_sites)} sites from pms.parking_site")
    return db.query(Site).order_by(Site.id.asc()).all()
