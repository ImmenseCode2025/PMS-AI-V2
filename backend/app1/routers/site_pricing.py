from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models.site import Site
from ..models.site_pricing import SitePriceLog, SiteVehiclePrice
from ..models.user import User
from ..services.auth_service import get_current_user, require_role, apply_site_scope, ensure_site_access
from ..services.site_pricing_service import (
    get_last_sync_status,
    get_site_vehicle_price,
    sync_site_pricing,
)

router = APIRouter(prefix="/site-pricing", tags=["Site Pricing"])


def _price_dict(row: SiteVehiclePrice, site_name: Optional[str] = None) -> dict:
    return {
        "id": row.id,
        "site_id": row.site_id,
        "site_name": site_name,
        "vehicle_type_id": row.vehicle_type_id,
        "vehicle_type_name": row.vehicle_type_name,
        "amount": row.amount,
        "currency": row.currency,
        "is_active": row.is_active,
        "source": row.source,
        "last_synced_at": row.last_synced_at,
        "updated_at": row.updated_at,
    }


@router.get("")
def list_site_prices(
    site_id: Optional[int] = Query(None),
    include_inactive: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Current per-site, per-vehicle-type ticket prices."""
    query = apply_site_scope(
        db.query(SiteVehiclePrice, Site.name).join(Site, Site.id == SiteVehiclePrice.site_id),
        SiteVehiclePrice.site_id,
        current_user,
    )
    if site_id is not None:
        ensure_site_access(current_user, site_id)
        query = query.filter(SiteVehiclePrice.site_id == site_id)
    if not include_inactive:
        query = query.filter(SiteVehiclePrice.is_active.is_(True))
    rows = query.order_by(SiteVehiclePrice.site_id.asc(), SiteVehiclePrice.vehicle_type_id.asc()).all()
    return [_price_dict(row, name) for row, name in rows]


@router.get("/logs")
def list_price_logs(
    site_id: Optional[int] = Query(None),
    vehicle_type: Optional[str] = Query(None),
    change_type: Optional[str] = Query(None, description="CREATED, UPDATED, REMOVED, REACTIVATED"),
    limit: int = Query(200, ge=1, le=1000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Price change history."""
    query = apply_site_scope(db.query(SitePriceLog), SitePriceLog.site_id, current_user)
    if site_id is not None:
        ensure_site_access(current_user, site_id)
        query = query.filter(SitePriceLog.site_id == site_id)
    if vehicle_type:
        query = query.filter(SitePriceLog.vehicle_type_name == vehicle_type.strip().lower())
    if change_type:
        query = query.filter(SitePriceLog.change_type == change_type.strip().upper())
    logs = query.order_by(SitePriceLog.changed_at.desc(), SitePriceLog.id.desc()).limit(limit).all()
    return [
        {
            "id": log.id,
            "sync_run_id": log.sync_run_id,
            "site_id": log.site_id,
            "vehicle_type_id": log.vehicle_type_id,
            "vehicle_type_name": log.vehicle_type_name,
            "change_type": log.change_type,
            "old_amount": log.old_amount,
            "new_amount": log.new_amount,
            "source": log.source,
            "changed_at": log.changed_at,
        }
        for log in logs
    ]


@router.get("/resolve")
def resolve_price(
    site_id: int = Query(...),
    vehicle_type: str = Query("car"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Price a ticket would get for this site and vehicle type (detector aliases applied)."""
    ensure_site_access(current_user, site_id)
    row = get_site_vehicle_price(db, site_id, vehicle_type)
    return {
        "site_id": site_id,
        "vehicle_type": vehicle_type,
        "matched_vehicle_type": row.vehicle_type_name if row else None,
        "amount": float(row.amount) if row else float(settings.DEFAULT_TICKET_AMOUNT),
        "is_default": row is None,
    }


@router.get("/sync/status")
def sync_status(current_user: User = Depends(get_current_user)):
    return get_last_sync_status()


@router.post("/sync")
async def trigger_sync(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator"])),
):
    """Runs the public-info site & pricing sync now."""
    result = await run_in_threadpool(sync_site_pricing, db)
    if result.get("status") == "error":
        raise HTTPException(status_code=502, detail=result)
    return result
