"""
Site & vehicle-type pricing sync from the PMS public-info API.

GET {SITE_PRICING_SYNC_URL} returns:
    {"statusCode": 200, "data": [
        {"id": 31, "name": "Clifton Center", "sgi": "KMCPS17", "location": null,
         "latitude": null, "longitude": null, "area": 500, "status": "active",
         "pricing": [{"vehicleTypeId": 1, "vehicleTypeName": "car", "amount": 200}, ...]},
        ...]}

Each run:
  * validates every site record (invalid records are skipped, not fatal),
  * registers sites that do not exist locally (PMS id is used as the local site id),
  * updates name / code / status / location of existing sites when they change,
  * upserts the per-vehicle-type prices and writes a SitePriceLog row for every
    created, updated, removed or reactivated price.

If the API is unreachable or returns no sites, nothing in the database is touched.
"""

import asyncio
import json
import logging
import threading
import urllib.request
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy.orm import Session

from ..config import settings
from ..database import SessionLocal
from ..models.site import Site
from ..models.site_pricing import SitePriceLog, SiteVehiclePrice
from .audit_service import log_audit_event

logger = logging.getLogger("site_pricing_service")

SOURCE = "pms_public_info"
_AMOUNT_EPSILON = 0.005

_sync_lock = threading.Lock()
_last_run: Dict[str, Any] = {"status": "never_run"}


# --------------------------------------------------------------------------- #
# Validation schemas for the external API
# --------------------------------------------------------------------------- #
class PublicPricing(BaseModel):
    vehicleTypeId: int = Field(gt=0)
    vehicleTypeName: str = Field(min_length=1, max_length=50)
    amount: float = Field(ge=0)

    @field_validator("vehicleTypeName")
    @classmethod
    def _normalize_name(cls, v: str) -> str:
        v = v.strip().lower()
        if not v:
            raise ValueError("vehicleTypeName is blank")
        return v


class PublicSite(BaseModel):
    id: int = Field(gt=0)
    name: str = Field(min_length=1, max_length=150)
    sgi: Optional[str] = Field(default=None, max_length=50)
    location: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    area: Optional[float] = None
    status: Optional[str] = None
    pricing: List[PublicPricing] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name is blank")
        return v

    @field_validator("sgi")
    @classmethod
    def _strip_sgi(cls, v: Optional[str]) -> Optional[str]:
        return (v or "").strip() or None

    @field_validator("latitude")
    @classmethod
    def _check_lat(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -90 <= v <= 90:
            raise ValueError("latitude out of range")
        return v

    @field_validator("longitude")
    @classmethod
    def _check_lng(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -180 <= v <= 180:
            raise ValueError("longitude out of range")
        return v


# --------------------------------------------------------------------------- #
# Vehicle type normalization & price lookup (used by ticket generation)
# --------------------------------------------------------------------------- #
def _alias_map() -> Dict[str, str]:
    aliases: Dict[str, str] = {}
    for pair in (settings.VEHICLE_TYPE_ALIASES or "").split(","):
        if ":" in pair:
            src, dst = pair.split(":", 1)
            if src.strip() and dst.strip():
                aliases[src.strip().lower()] = dst.strip().lower()
    return aliases


def normalize_vehicle_type(vehicle_type: Optional[str]) -> str:
    return (vehicle_type or "car").strip().lower() or "car"


def get_site_vehicle_price(db: Session, site_id: int, vehicle_type: Optional[str]) -> Optional[SiteVehiclePrice]:
    """Active price row for the site + vehicle type (direct name first, then detector alias)."""
    vt = normalize_vehicle_type(vehicle_type)
    candidates = [vt]
    alias = _alias_map().get(vt)
    if alias and alias != vt:
        candidates.append(alias)

    for name in candidates:
        row = (
            db.query(SiteVehiclePrice)
            .filter(
                SiteVehiclePrice.site_id == site_id,
                SiteVehiclePrice.vehicle_type_name == name,
                SiteVehiclePrice.is_active.is_(True),
            )
            .first()
        )
        if row:
            return row
    return None


def resolve_ticket_amount(db: Session, site_id: int, vehicle_type: Optional[str]) -> float:
    """Ticket amount for a site and vehicle type; falls back to DEFAULT_TICKET_AMOUNT."""
    row = get_site_vehicle_price(db, site_id, vehicle_type)
    if row:
        return float(row.amount)
    logger.warning(
        "No synced price for site #%s vehicle type '%s'; using default amount %.2f",
        site_id, vehicle_type, settings.DEFAULT_TICKET_AMOUNT,
    )
    return float(settings.DEFAULT_TICKET_AMOUNT)


# --------------------------------------------------------------------------- #
# Fetch
# --------------------------------------------------------------------------- #
def fetch_public_site_info() -> List[Dict[str, Any]]:
    req = urllib.request.Request(
        settings.SITE_PRICING_SYNC_URL,
        headers={"Accept": "application/json", "User-Agent": "PMS-AI-Backend"},
    )
    with urllib.request.urlopen(req, timeout=settings.SITE_PRICING_SYNC_TIMEOUT_SEC) as resp:
        if resp.status != 200:
            raise RuntimeError(f"public-info API returned HTTP {resp.status}")
        payload = json.loads(resp.read().decode("utf-8"))

    if not isinstance(payload, dict):
        raise RuntimeError("public-info API returned a non-object payload")
    status_code = payload.get("statusCode")
    if status_code is not None and int(status_code) != 200:
        raise RuntimeError(f"public-info API statusCode={status_code}: {payload.get('message')}")
    data = payload.get("data")
    if not isinstance(data, list):
        raise RuntimeError("public-info API payload has no 'data' list")
    return data


# --------------------------------------------------------------------------- #
# Apply
# --------------------------------------------------------------------------- #
def _status_value(status: Optional[str]) -> str:
    return "Active" if (status or "").strip().lower() == "active" else "Inactive"


def _capacity_from_area(area: Optional[float]) -> int:
    area = float(area or 0)
    if area <= 0:
        return 500
    return int(area) if area >= 50 else int(area * 10)


def _upsert_site(db: Session, ps: PublicSite, stats: Dict[str, Any]) -> Optional[Site]:
    site = db.query(Site).filter(Site.id == ps.id).first()
    code = ps.sgi or f"SITE-{ps.id}"

    if site is None:
        # A site may already exist locally under a different id with the same SGI code.
        code_owner = db.query(Site).filter(Site.code == code).first()
        if code_owner is not None:
            logger.warning(
                "PMS site #%s (%s) matches local site #%s by code; linking prices to the local site.",
                ps.id, code, code_owner.id,
            )
            site = code_owner
        else:
            site = Site(
                id=ps.id,
                code=code,
                name=ps.name,
                address=ps.location or ps.name,
                city="Karachi",
                latitude=ps.latitude,
                longitude=ps.longitude,
                site_manager_name="KMC Parking Control",
                time_zone="Asia/Karachi",
                operating_hours="24/7 (Mon - Sun)",
                status=_status_value(ps.status),
                total_capacity=_capacity_from_area(ps.area),
                notes=f"Auto-registered from PMS public-info API (SGI: {code})",
            )
            db.add(site)
            db.flush()
            stats["sites_created"].append({"site_id": site.id, "code": code, "name": ps.name})
            log_audit_event(
                db=db, action="SITE_AUTO_REGISTER", resource_type="Site", resource_id=str(site.id),
                details={"code": code, "name": ps.name, "source": SOURCE}, commit=False,
            )
            return site

    changes: Dict[str, Dict[str, Any]] = {}

    def _set(attr: str, value: Any):
        old = getattr(site, attr)
        if value is not None and old != value:
            changes[attr] = {"old": old, "new": value}
            setattr(site, attr, value)

    _set("name", ps.name)
    _set("status", _status_value(ps.status))
    _set("latitude", ps.latitude)
    _set("longitude", ps.longitude)
    if ps.location:
        _set("address", ps.location)
    if site.code != code and not db.query(Site).filter(Site.code == code, Site.id != site.id).first():
        _set("code", code)

    if changes:
        stats["sites_updated"].append({"site_id": site.id, "changes": changes})
        log_audit_event(
            db=db, action="SITE_SYNC_UPDATE", resource_type="Site", resource_id=str(site.id),
            details={"changes": changes, "source": SOURCE}, commit=False,
        )
    return site


def _log_price(db: Session, run_id: str, site_id: int, vt_id: int, vt_name: str,
               change_type: str, old: Optional[float], new: Optional[float], now: datetime):
    db.add(SitePriceLog(
        sync_run_id=run_id, site_id=site_id, vehicle_type_id=vt_id, vehicle_type_name=vt_name,
        change_type=change_type, old_amount=old, new_amount=new, source=SOURCE, changed_at=now,
    ))


def _sync_site_prices(db: Session, site: Site, ps: PublicSite, run_id: str, now: datetime, stats: Dict[str, Any]):
    incoming: Dict[int, PublicPricing] = {}
    for p in ps.pricing:
        if p.vehicleTypeId in incoming:
            logger.warning("Site #%s lists vehicleTypeId %s twice; using the last entry.", ps.id, p.vehicleTypeId)
        incoming[p.vehicleTypeId] = p

    existing = {
        row.vehicle_type_id: row
        for row in db.query(SiteVehiclePrice).filter(SiteVehiclePrice.site_id == site.id).all()
    }

    for vt_id, p in incoming.items():
        row = existing.get(vt_id)
        amount = round(float(p.amount), 2)
        if row is None:
            db.add(SiteVehiclePrice(
                site_id=site.id, vehicle_type_id=vt_id, vehicle_type_name=p.vehicleTypeName,
                amount=amount, is_active=True, source=SOURCE, last_synced_at=now,
            ))
            _log_price(db, run_id, site.id, vt_id, p.vehicleTypeName, "CREATED", None, amount, now)
            stats["prices_created"] += 1
            continue

        if not row.is_active:
            _log_price(db, run_id, site.id, vt_id, p.vehicleTypeName, "REACTIVATED", row.amount, amount, now)
            row.is_active = True
            stats["prices_reactivated"] += 1
        elif abs(float(row.amount) - amount) > _AMOUNT_EPSILON:
            _log_price(db, run_id, site.id, vt_id, p.vehicleTypeName, "UPDATED", row.amount, amount, now)
            stats["prices_updated"] += 1
            stats["price_changes"].append({
                "site_id": site.id, "vehicle_type": p.vehicleTypeName,
                "old_amount": row.amount, "new_amount": amount,
            })

        row.amount = amount
        row.vehicle_type_name = p.vehicleTypeName
        row.last_synced_at = now

    # Vehicle types no longer offered at this site are deactivated, not deleted.
    for vt_id, row in existing.items():
        if vt_id not in incoming and row.is_active:
            row.is_active = False
            row.last_synced_at = now
            _log_price(db, run_id, site.id, vt_id, row.vehicle_type_name, "REMOVED", row.amount, None, now)
            stats["prices_removed"] += 1


def sync_site_pricing(db: Session, raw_sites: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Runs one full sync. Safe to call concurrently; overlapping calls are skipped."""
    global _last_run
    if not _sync_lock.acquire(blocking=False):
        return {"status": "skipped", "message": "A pricing sync is already running."}

    run_id = uuid.uuid4().hex
    started = datetime.utcnow()
    stats: Dict[str, Any] = {
        "run_id": run_id, "started_at": started.isoformat(), "status": "success",
        "sites_received": 0, "sites_invalid": [], "sites_created": [], "sites_updated": [],
        "prices_created": 0, "prices_updated": 0, "prices_removed": 0, "prices_reactivated": 0,
        "price_changes": [],
    }
    try:
        if raw_sites is None:
            raw_sites = fetch_public_site_info()
        stats["sites_received"] = len(raw_sites)
        if not raw_sites:
            raise RuntimeError("public-info API returned zero sites; keeping existing data")

        now = datetime.utcnow()
        for raw in raw_sites:
            try:
                ps = PublicSite.model_validate(raw)
            except ValidationError as ve:
                site_ref = raw.get("id") if isinstance(raw, dict) else None
                stats["sites_invalid"].append({"id": site_ref, "errors": ve.errors(include_url=False)})
                logger.warning("Skipping invalid site record %s: %s", site_ref, ve)
                continue

            try:
                with db.begin_nested():
                    site = _upsert_site(db, ps, stats)
                    if site is not None:
                        _sync_site_prices(db, site, ps, run_id, now, stats)
            except Exception as ex:
                logger.exception("Failed to sync PMS site #%s", ps.id)
                stats["sites_invalid"].append({"id": ps.id, "errors": [str(ex)]})

        db.commit()

        has_changes = (
            stats["sites_created"] or stats["sites_updated"] or stats["prices_created"]
            or stats["prices_updated"] or stats["prices_removed"] or stats["prices_reactivated"]
        )
        if has_changes:
            log_audit_event(
                db=db, action="SITE_PRICING_SYNC", resource_type="Site", resource_id=run_id,
                details={k: v for k, v in stats.items() if k not in ("status",)},
            )
        logger.info(
            "Site pricing sync %s: %d sites received, %d created, %d updated; prices +%d ~%d -%d (invalid: %d)",
            run_id, stats["sites_received"], len(stats["sites_created"]), len(stats["sites_updated"]),
            stats["prices_created"], stats["prices_updated"], stats["prices_removed"], len(stats["sites_invalid"]),
        )
    except Exception as ex:
        db.rollback()
        stats["status"] = "error"
        stats["error"] = str(ex)
        logger.error("Site pricing sync failed: %s", ex)
    finally:
        stats["finished_at"] = datetime.utcnow().isoformat()
        _last_run = stats
        _sync_lock.release()
    return stats


def get_last_sync_status() -> Dict[str, Any]:
    return {
        **_last_run,
        "enabled": settings.SITE_PRICING_SYNC_ENABLED,
        "interval_minutes": settings.SITE_PRICING_SYNC_INTERVAL_MINUTES,
        "source_url": settings.SITE_PRICING_SYNC_URL,
    }


# --------------------------------------------------------------------------- #
# Scheduler
# --------------------------------------------------------------------------- #
def _run_sync_once():
    db = SessionLocal()
    try:
        return sync_site_pricing(db)
    finally:
        db.close()


async def site_pricing_sync_loop():
    """Runs immediately, then every SITE_PRICING_SYNC_INTERVAL_MINUTES until cancelled."""
    interval = max(60.0, settings.SITE_PRICING_SYNC_INTERVAL_MINUTES * 60)
    logger.info("Site pricing sync scheduled every %.0f minutes from %s", interval / 60, settings.SITE_PRICING_SYNC_URL)
    while True:
        try:
            await asyncio.to_thread(_run_sync_once)
        except Exception:
            logger.exception("Unexpected error in site pricing sync loop")
        await asyncio.sleep(interval)
