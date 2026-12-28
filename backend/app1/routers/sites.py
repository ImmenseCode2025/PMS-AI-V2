from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List
from datetime import datetime, date

from ..database import get_db
from ..models.site import Site
from ..models.camera import Camera
from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent
from ..models.user import User
from ..schemas import SiteCreate, SiteUpdate, SiteResponse
from ..services.auth_service import get_current_user, require_role, apply_site_scope, ensure_site_access
from ..services.audit_service import log_audit_event
from ..services.pms_mysql_service import sync_pms_sites_to_local_db
from ..services.time_utils import local_day_start_utc

router = APIRouter(prefix="/sites", tags=["Site Management"])

def populate_site_stats(site: Site, db: Session) -> SiteResponse:
    today_start = local_day_start_utc(site.time_zone)
    
    total_cams = db.query(Camera).filter(Camera.site_id == site.id).count()
    online_cams = db.query(Camera).filter(Camera.site_id == site.id, Camera.stream_status == "Online").count()
    today_counts = db.query(VehicleEvent).filter(VehicleEvent.site_id == site.id, VehicleEvent.timestamp >= today_start, VehicleEvent.negated_at.is_(None)).count()
    active_tickets = db.query(ParkingTicket).filter(ParkingTicket.site_id == site.id, ParkingTicket.ticket_status == "Active").count()

    resp = SiteResponse(
        id=site.id,
        code=site.code,
        name=site.name,
        address=site.address,
        city=site.city,
        latitude=site.latitude,
        longitude=site.longitude,
        site_manager_name=site.site_manager_name,
        time_zone=site.time_zone,
        operating_hours=site.operating_hours,
        status=site.status,
        total_capacity=site.total_capacity,
        company_id=getattr(site, "company_id", 7) or 7,
        current_occupancy=min(site.total_capacity, max(0, active_tickets + int(today_counts * 0.15))),
        total_cameras=total_cams,
        online_cameras=online_cams,
        today_vehicle_count=today_counts,
        notes=site.notes,
        created_at=site.created_at
    )
    return resp

@router.get("", response_model=List[SiteResponse])
def list_sites(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    # PMS synchronization runs at API startup and via /sync-pms. Keep ordinary
    # polling reads local so frequent UI refreshes do not repeat external DB syncs.
    sites = apply_site_scope(db.query(Site), Site.id, current_user).order_by(Site.id.asc()).all()
    return [populate_site_stats(s, db) for s in sites]

@router.post("/sync-pms", response_model=List[SiteResponse])
def trigger_pms_sync(db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator"]))):
    """Explicitly triggers synchronization with MySQL pms.parking_site."""
    sites = sync_pms_sites_to_local_db(db)
    return [populate_site_stats(s, db) for s in sites]

@router.post("", response_model=SiteResponse)
def create_site(payload: SiteCreate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator"]))):
    existing = db.query(Site).filter(Site.code == payload.code).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Site code '{payload.code}' already exists")

    site = Site(
        code=payload.code,
        name=payload.name,
        address=payload.address,
        city=payload.city,
        latitude=payload.latitude,
        longitude=payload.longitude,
        site_manager_id=payload.site_manager_id,
        site_manager_name=payload.site_manager_name,
        time_zone=payload.time_zone,
        operating_hours=payload.operating_hours,
        status=payload.status,
        total_capacity=payload.total_capacity,
        company_id=payload.company_id or 7,
        notes=payload.notes
    )
    db.add(site)
    db.commit()
    db.refresh(site)

    log_audit_event(
        db=db,
        action="SITE_CREATE",
        resource_type="Site",
        resource_id=str(site.id),
        actor=current_user,
        details={"code": site.code, "name": site.name}
    )
    return populate_site_stats(site, db)

@router.get("/{site_id}", response_model=SiteResponse)
def get_site(site_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site not found")
    ensure_site_access(current_user, site.id)
    return populate_site_stats(site, db)

@router.put("/{site_id}", response_model=SiteResponse)
def update_site(site_id: int, payload: SiteUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site not found")
    ensure_site_access(current_user, site.id)

    for k, v in payload.dict(exclude_unset=True).items():
        setattr(site, k, v)
    db.commit()
    db.refresh(site)

    log_audit_event(
        db=db,
        action="SITE_UPDATE",
        resource_type="Site",
        resource_id=str(site.id),
        actor=current_user,
        details={"name": site.name, "status": site.status}
    )
    return populate_site_stats(site, db)
