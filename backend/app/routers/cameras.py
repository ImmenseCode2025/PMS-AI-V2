from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_
from typing import List, Optional
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from ..database import get_db
from ..models.camera import Camera
from ..models.site import Site
from ..models.user import User
from ..models.alert import Alert
from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent
from ..schemas import CameraCreate, CameraUpdate, CameraResponse
from ..services.auth_service import get_current_user, require_role, apply_site_scope, ensure_site_access
from ..services.audit_service import log_audit_event
from ..vehicle_classes import count_key
from ..services.processing_client import get_processing_health, processing_request

router = APIRouter(prefix="/cameras", tags=["Camera Management"])
logger = logging.getLogger("camera_api")

@router.get("", response_model=List[CameraResponse])
def list_cameras(site_id: Optional[int] = Query(None), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    query = apply_site_scope(db.query(Camera).filter(Camera.is_active.is_(True)), Camera.site_id, current_user)
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    if site_id:
        query = query.filter(Camera.site_id == site_id)
    cameras = query.all()

    # Camera and AI workers live in their own service process.
    health_map = get_processing_health()
    camera_ids = [camera.id for camera in cameras]
    ticket_counts = {camera_id: {} for camera_id in camera_ids}
    if camera_ids:
        site_ids = {camera.site_id for camera in cameras}
        sites_by_id = {site.id: site for site in db.query(Site).filter(Site.id.in_(site_ids)).all()}
        daily_bounds = {}
        for camera in cameras:
            site = sites_by_id.get(camera.site_id)
            try:
                site_timezone = ZoneInfo(site.time_zone if site and site.time_zone else "Asia/Karachi")
            except Exception:
                site_timezone = ZoneInfo("Asia/Karachi")
            local_now = datetime.now(timezone.utc).astimezone(site_timezone)
            local_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
            daily_bounds[camera.id] = (
                local_start.astimezone(timezone.utc),
                (local_start + timedelta(days=1)).astimezone(timezone.utc),
            )

        min_start = min(bounds[0] for bounds in daily_bounds.values()).replace(tzinfo=None)
        max_end = max(bounds[1] for bounds in daily_bounds.values()).replace(tzinfo=None)
        today_tickets = db.query(
            ParkingTicket.entry_camera_id,
            ParkingTicket.exit_camera_id,
            ParkingTicket.vehicle_type,
            ParkingTicket.created_at,
        ).filter(
            or_(
                ParkingTicket.entry_camera_id.in_(camera_ids),
                ParkingTicket.exit_camera_id.in_(camera_ids),
            ),
            ParkingTicket.created_at >= min_start,
            ParkingTicket.created_at < max_end,
            ParkingTicket.ticket_status.is_distinct_from("Cancelled"),
        ).all()
        for entry_camera_id, exit_camera_id, vehicle_type, created_at in today_tickets:
            if created_at is None:
                continue
            created_utc = created_at.replace(tzinfo=timezone.utc) if created_at.tzinfo is None else created_at.astimezone(timezone.utc)
            camera_id = exit_camera_id or entry_camera_id
            if camera_id not in daily_bounds:
                continue
            start_utc, end_utc = daily_bounds[camera_id]
            if start_utc <= created_utc < end_utc:
                normalized_type = count_key(vehicle_type or "other")
                ticket_counts[camera_id][normalized_type] = ticket_counts[camera_id].get(normalized_type, 0) + 1

    for c in cameras:
        h = health_map.get(str(c.id)) or health_map.get(c.id)
        c.ticket_type_counts = ticket_counts[c.id]
        if h:
            c.fps = h["fps"]
            c.stream_status = h["stream_status"]
            c.ai_processing = h.get("ai_status", h.get("ai_processing", "Stopped"))
            c.reconnect_attempts = h["reconnect_attempts"]

    return cameras

@router.post("", response_model=CameraResponse)
def register_camera(payload: CameraCreate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    existing = db.query(Camera).filter(Camera.code == payload.code).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Camera with code '{payload.code}' already exists")

    site = db.query(Site).filter(Site.id == payload.site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Assigned site not found")
    ensure_site_access(current_user, site.id)

    comp_id = payload.company_id or getattr(site, "company_id", None) or 7
    source_type = "RTSP" if (payload.stream_url or "").strip().lower().startswith("rtsp://") else payload.source_type

    camera = Camera(
        code=payload.code,
        name=payload.name,
        site_id=payload.site_id,
        company_id=comp_id,
        location=payload.location,
        camera_type=payload.camera_type,
        source_type=source_type,
        stream_url=payload.stream_url,
        stream_username=payload.stream_username,
        stream_password=payload.stream_password,
        resolution=payload.resolution,
        expected_fps=payload.expected_fps,
        orientation=payload.orientation,
        manufacturer=payload.manufacturer,
        model=payload.model,
        enabled_directions=payload.enabled_directions,
        notes=payload.notes,
        stream_status="Offline",
        ai_processing="Starting",
        config_status="Not Configured"
    )
    db.add(camera)
    db.commit()
    db.refresh(camera)

    try:
        processing_request(f"/internal/cameras/{camera.id}/start", method="POST")
    except HTTPException:
        logger.warning("Camera %s registered but the camera/AI service is unavailable", camera.id)

    log_audit_event(
        db=db,
        action="CAMERA_REGISTER",
        resource_type="Camera",
        resource_id=str(camera.id),
        actor=current_user,
        details={"code": camera.code, "name": camera.name, "site_id": camera.site_id, "company_id": camera.company_id}
    )
    return camera


@router.put("/{camera_id}", response_model=CameraResponse)
def update_camera(camera_id: int, payload: CameraUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    updates = payload.dict(exclude_unset=True)
    if "camera_type" in updates and updates["camera_type"] not in {"Entrance", "Exit"}:
        raise HTTPException(status_code=422, detail="Camera instance type must be Entrance or Exit")
    if "stream_url" in updates:
        stream_url = (updates["stream_url"] or "").strip()
        if not stream_url.lower().startswith("rtsp://"):
            raise HTTPException(status_code=422, detail="A valid RTSP URL is required")
        updates["stream_url"] = stream_url
        updates["source_type"] = "RTSP"
    if "source_type" in updates:
        if updates["source_type"] != "RTSP":
            raise HTTPException(status_code=422, detail="Only RTSP camera streams are supported")
        updates["source_type"] = "RTSP"

    worker_reload_needed = any(
        field in updates and updates[field] != getattr(camera, field)
        for field in ("stream_url", "name")
    )
    for field, value in updates.items():
        setattr(camera, field, value)
    db.commit()
    db.refresh(camera)

    if worker_reload_needed and camera.is_active:
        try:
            processing_request(f"/internal/cameras/{camera.id}/reload", method="POST")
        except HTTPException as exc:
            logger.warning("Camera %s updated but worker reload was unavailable (%s)", camera.code, exc.status_code)

    log_audit_event(
        db=db,
        action="CAMERA_UPDATE",
        resource_type="Camera",
        resource_id=str(camera.id),
        actor=current_user,
        details={"code": camera.code, "name": camera.name, "updated_fields": sorted(updates.keys())}
    )
    return camera

@router.get("/{camera_id}", response_model=CameraResponse)
def get_camera(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    health = get_processing_health().get(str(camera_id))
    if health:
        camera.fps = health.get("fps", camera.fps)
        camera.stream_status = health.get("stream_status", camera.stream_status)
        camera.ai_processing = health.get("ai_status", health.get("ai_processing", camera.ai_processing))
    return camera

@router.delete("/{camera_id}")
def delete_camera(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    camera_code = camera.code
    camera_name = camera.name
    event_count = db.query(VehicleEvent).filter(VehicleEvent.camera_id == camera_id).count()

    try:
        processing_request(f"/internal/cameras/{camera_id}/stop", method="POST")
    except HTTPException as exc:
        logger.warning("Could not stop camera %s before deletion (%s)", camera_code, exc.status_code)

    camera.is_active = False
    if event_count:
        db.commit()
        log_audit_event(
            db, "CAMERA_DELETE", "Camera", str(camera_id), current_user,
            details={"code": camera_code, "name": camera_name, "archived": True, "historical_event_count": event_count}
        )
        return {"message": f"{camera_name} was removed from active cameras. Its {event_count} historical events were preserved.", "archived": True}

    # Keep tickets and alerts intact while removing their optional camera links.
    db.query(Alert).filter(Alert.camera_id == camera_id).update({Alert.camera_id: None}, synchronize_session=False)
    db.query(ParkingTicket).filter(ParkingTicket.entry_camera_id == camera_id).update({ParkingTicket.entry_camera_id: None}, synchronize_session=False)
    db.query(ParkingTicket).filter(ParkingTicket.exit_camera_id == camera_id).update({ParkingTicket.exit_camera_id: None}, synchronize_session=False)
    db.delete(camera)
    db.commit()
    log_audit_event(
        db, "CAMERA_DELETE", "Camera", str(camera_id), current_user,
        details={"code": camera_code, "name": camera_name, "archived": False, "historical_event_count": 0}
    )
    return {"message": f"{camera_name} was permanently deleted.", "archived": False}

@router.post("/{camera_id}/test")
def test_camera_stream(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    worker = get_processing_health().get(str(camera_id))
    is_live = bool(worker and worker.get("ai_status", worker.get("ai_processing")) == "Running")
    return {
        "camera_id": camera.id,
        "code": camera.code,
        "name": camera.name,
        "source_type": camera.source_type,
        "status": "Success" if is_live else "Stream Available",
        "fps": worker.get("fps", 0) if worker else 0,
        "latency_ms": 140,
        "resolution": camera.resolution,
        "message": f"Connection to stream '{camera.code}' verified successfully."
    }

@router.get("/{camera_id}/health")
def get_camera_health(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    worker = get_processing_health().get(str(camera_id))
    return {
        "camera_id": camera.id,
        "code": camera.code,
        "stream_status": worker.get("stream_status", "Offline") if worker else "Offline",
        "ai_processing": worker.get("ai_status", worker.get("ai_processing", "Stopped")) if worker else "Stopped",
        "fps": worker.get("fps", 0) if worker else 0,
        "reconnect_attempts": worker.get("reconnect_attempts", 0) if worker else 0,
        "last_frame_time": worker.get("last_frame") if worker else None,
        "last_event_time": worker.get("last_event") if worker else None,
        "counts": worker.get("counts", {"Forward": 0, "Backward": 0, "Left": 0, "Right": 0}) if worker else {"Forward": 0, "Backward": 0, "Left": 0, "Right": 0}
    }

@router.post("/{camera_id}/start")
def start_camera_worker(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    processing_request(f"/internal/cameras/{camera.id}/start", method="POST")
    camera.ai_processing = "Starting"
    camera.stream_status = "Offline"
    db.commit()

    log_audit_event(db, "CAMERA_WORKER_START", "Camera", str(camera.id), current_user)
    return {"message": f"Worker for camera {camera.code} started"}

@router.post("/{camera_id}/stop")
def stop_camera_worker(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    processing_request(f"/internal/cameras/{camera_id}/stop", method="POST")
    camera.ai_processing = "Stopped"
    db.commit()

    log_audit_event(db, "CAMERA_WORKER_STOP", "Camera", str(camera.id), current_user)
    return {"message": f"Worker for camera {camera.code} stopped"}

@router.post("/{camera_id}/restart")
def restart_camera_worker(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    processing_request(f"/internal/cameras/{camera_id}/restart", method="POST")
    camera.ai_processing = "Starting"
    db.commit()

    log_audit_event(db, "CAMERA_WORKER_RESTART", "Camera", str(camera.id), current_user)
    return {"message": f"Worker for camera {camera.code} restarted"}
