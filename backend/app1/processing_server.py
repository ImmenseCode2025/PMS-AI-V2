"""Isolated camera capture and AI inference service."""
import asyncio
import hmac
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Dict, List, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from sqlalchemy.orm import Session

from .config import settings
from .database import SessionLocal
from .models import AIConfiguration, Camera, VehicleEvent
from .vehicle_classes import is_legacy_config, parse_enabled_classes
from .ai_engine.worker_manager import worker_manager
from .ai_engine.camera_worker import random_event_suffix
from .ai_engine import refiner_scheduler
from .services.alert_service import create_alert
from .services.ticket_service import create_ai_ticket
from .services.auth_service import decode_media_token, mask_plate, media_token_allows_site

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("camera_ai_service")
service_loop = None
stop_bootstrap = threading.Event()

# Database work triggered by camera workers (tickets, events, alerts) runs on
# this single background thread so a slow MySQL round-trip never stalls a
# camera's capture/inference loop. One thread keeps ticket numbering serial.
db_tasks = ThreadPoolExecutor(max_workers=1, thread_name_prefix="camera-db")
_last_health_status: dict = {}

# Live feeds never go faster than the AI produces frames, nor than STREAM_MAX_FPS.
MJPEG_MAX_FPS = min(settings.STREAM_MAX_FPS, settings.AI_MAX_FPS)


PLATE_FIELDS = ("vehicle_registration", "license_plate")


def _mask_plate_fields(message: dict) -> dict:
    """Copy of a live-feed message with plate fields masked (top level and inside "data")."""
    masked = dict(message)
    for field in PLATE_FIELDS:
        if field in masked:
            masked[field] = mask_plate(masked[field])
    if isinstance(masked.get("data"), dict):
        data = dict(masked["data"])
        for field in PLATE_FIELDS:
            if field in data:
                data[field] = mask_plate(data[field])
        masked["data"] = data
    return masked


class ConnectionManager:
    """Live-feed subscribers; each only receives messages for the sites its media token allows."""

    def __init__(self):
        self.connections: Dict[WebSocket, dict] = {}

    async def connect(self, websocket: WebSocket, token_payload: dict):
        await websocket.accept()
        self.connections[websocket] = token_payload

    def disconnect(self, websocket: WebSocket):
        self.connections.pop(websocket, None)

    async def broadcast(self, message: dict):
        payload = json.dumps(message)
        masked_payload = None  # built lazily, only if a masked viewer is connected
        data = message.get("data") if isinstance(message.get("data"), dict) else {}
        site_id = data.get("site_id", message.get("site_id"))
        for connection, token_payload in list(self.connections.items()):
            if not media_token_allows_site(token_payload, site_id):
                continue
            text = payload
            if token_payload.get("mp"):
                # A.8.11: viewers whose role masks plates never receive full registrations.
                if masked_payload is None:
                    masked_payload = json.dumps(_mask_plate_fields(message))
                text = masked_payload
            try:
                await connection.send_text(text)
            except Exception:
                self.disconnect(connection)


connections = ConnectionManager()


def _broadcast_from_worker(message: dict):
    if service_loop and service_loop.is_running():
        asyncio.run_coroutine_threadsafe(connections.broadcast(message), service_loop)


def handle_camera_health(data: dict):
    status = str(data.get("status", "")).lower()
    previous = _last_health_status.get(data.get("camera_id"))
    _last_health_status[data.get("camera_id")] = status
    # Health reports arrive every second per camera; only touch the database
    # when a camera newly becomes offline/unstable.
    if status in {"offline", "unstable"} and status != previous:
        db_tasks.submit(_record_camera_disconnect, dict(data))
    _broadcast_from_worker({"type": "CAMERA_HEALTH", "data": data})


def _record_camera_disconnect(data: dict):
    db = SessionLocal()
    try:
        camera = db.query(Camera).filter(Camera.id == data.get("camera_id")).first()
        if camera:
            create_alert(
                db=db,
                alert_type="Camera Disconnected",
                message=f"Camera {camera.name} has disconnected from its stream.",
                severity="High",
                site_id=camera.site_id,
                site_name=camera.site.name if camera.site else None,
                camera_id=camera.id,
                camera_name=camera.name,
                details={"stream_status": data.get("status"), "reconnect_attempts": data.get("reconnect_attempts", 0)},
            )
    except Exception:
        logger.exception("Could not create camera disconnect alert")
        db.rollback()
    finally:
        db.close()


def handle_vehicle_cross(event: dict):
    # One worker thread: a negation is always processed after the count it cancels.
    if event.get("count_effect") == "negate":
        db_tasks.submit(_record_vehicle_negation, dict(event))
    else:
        db_tasks.submit(_record_vehicle_cross, dict(event))


# How far back a negation gate looks for the count it cancels.
NEGATION_MATCH_WINDOW = timedelta(minutes=15)


def _record_vehicle_negation(event: dict):
    """A vehicle crossed a negation gate: take back its count.

    The cancelled count is, in order of preference: the same vehicle's count
    on this camera (its tracking ID), a count with the same number plate, or
    else the most recent count on this camera. Its vehicle event is marked
    negated and its AI ticket cancelled, so every total drops by one. Nothing
    is deleted, so the audit trail is kept.
    """
    db = SessionLocal()
    target = None
    ticket = None
    try:
        now_dt = datetime.utcnow()
        base = db.query(VehicleEvent).filter(
            VehicleEvent.camera_id == event["camera_id"],
            VehicleEvent.negated_at.is_(None),
            VehicleEvent.timestamp >= now_dt - NEGATION_MATCH_WINDOW,
        ).order_by(VehicleEvent.timestamp.desc(), VehicleEvent.id.desc())

        counted_id = event.get("counted_tracking_id")
        if counted_id is not None:
            target = base.filter(VehicleEvent.tracking_id == counted_id).first()
        plate = (event.get("license_plate") or "").strip()
        if target is None and plate:
            target = base.filter(VehicleEvent.license_plate == plate).first()
        if target is None:
            target = base.first()
        if target is None:
            logger.info(
                "Negation gate %s on camera %s: no recent count to cancel",
                event.get("line_name"), event.get("camera_id"),
            )
            return

        gate = event.get("line_name") or "negation gate"
        note = f"Count cancelled by {gate} at {now_dt.strftime('%Y-%m-%d %H:%M:%S')} UTC (track {event.get('tracking_id')})."
        target.negated_at = now_dt
        target.review_notes = f"{target.review_notes}\n{note}" if target.review_notes else note
        ticket = target.ticket
        if ticket is not None and (ticket.ticket_status or "Active") == "Active":
            ticket.ticket_status = "Cancelled"
            ticket.reconciliation_notes = (
                f"{ticket.reconciliation_notes}\n{note}" if ticket.reconciliation_notes else note
            )
        else:
            ticket = None
        db.commit()
        logger.info("Negation gate %s on camera %s cancelled event %s", gate, event.get("camera_id"), target.event_code)
        result = {
            "ticket_id": ticket.id if ticket else None,
            "ticket_number": ticket.ticket_number if ticket else None,
            "event_code": target.event_code,
        }
    except Exception:
        logger.exception("Could not apply negation gate for camera %s", event.get("camera_id"))
        db.rollback()
        return
    finally:
        db.close()

    _broadcast_from_worker({
        "type": "VEHICLE_EVENT",
        "data": {
            **result,
            "count_effect": "negate",
            "camera_id": event.get("camera_id"),
            "site_id": event.get("site_id"),
        },
    })


def _record_vehicle_cross(event: dict):
    direction = str(event.get("direction", "")).strip().lower()
    # A matching configured counting rule represents the operator's chosen
    # ticket-generating direction. Keep Forward as the default for unconfigured
    # crossings so ordinary exit/turn events don't create entry tickets.
    has_configured_rule = bool(event.get("rule_id") and event.get("rule_id") != "R-AUTO")
    is_default_entry_direction = direction in {"forward", "up", "inbound", "entry"}
    if not has_configured_rule and not is_default_entry_direction:
        return

    db = SessionLocal()
    ticket = None
    try:
        camera = db.query(Camera).filter(Camera.id == event["camera_id"]).first()
        is_exit_camera = bool(camera and str(camera.camera_type or "").strip().lower() == "exit")
        snapshot_url = event.get("snapshot_url")

        ticket = create_ai_ticket(
            db=db,
            site_id=event["site_id"],
            vehicle_registration=event.get("license_plate"),
            vehicle_type=event.get("vehicle_class") or "car",
            payment_status="Unpaid",
            ticket_status="Active",
            entry_camera_id=None if is_exit_camera else event["camera_id"],
            exit_camera_id=event["camera_id"] if is_exit_camera else None,
            snapshot_url=snapshot_url,
            commit=False
        )

        now_dt = datetime.utcnow()
        db_event = VehicleEvent(
            event_code=event.get("event_code") or f"EVT-{now_dt.strftime('%Y%m%d')}-{random_event_suffix()}",
            site_id=event["site_id"],
            camera_id=event["camera_id"],
            config_version=event.get("config_version", 1),
            tracking_id=event.get("tracking_id", 0),
            vehicle_class=event.get("vehicle_class") or "car",
            direction=event.get("direction", "Forward"),
            region_id=event.get("region_id"),
            rule_id=event.get("rule_id"),
            confidence=event.get("confidence", 0.95),
            license_plate=event.get("license_plate"),
            snapshot_url=snapshot_url,
            timestamp=now_dt,
            review_status="Unreviewed",
            ticket_id=ticket.id
        )
        db.add(db_event)
        db.commit()
        db.refresh(ticket)
    except Exception:
        logger.exception("Could not generate entry ticket for camera %s", event.get("camera_id"))
        db.rollback()
        ticket = None
    finally:
        db.close()

    # Broadcast vehicle crossing and newly created ticket evidence
    if ticket:
        _broadcast_from_worker({
            "type": "VEHICLE_EVENT",
            "data": {
                "ticket_id": ticket.id,
                "ticket_number": ticket.ticket_number,
                "snapshot_url": ticket.snapshot_url,
                "vehicle_registration": ticket.vehicle_registration,
                "camera_id": event.get("camera_id"),
                "site_id": event.get("site_id")
            }
        })


def _load_camera(camera_id: int):
    db = SessionLocal()
    try:
        camera = db.query(Camera).filter(Camera.id == camera_id).first()
        if not camera:
            return None
        config = db.query(AIConfiguration).filter(
            AIConfiguration.camera_id == camera.id,
            AIConfiguration.status == "Published",
        ).order_by(AIConfiguration.version.desc()).first()
        camera_data = {
            "id": camera.id, "code": camera.code, "name": camera.name,
            "site_id": camera.site_id, "source_type": camera.source_type,
            "stream_url": camera.stream_url,
        }
        config_data = None
        if config:
            config_data = {
                "version": config.version,
                "regions": json.loads(config.regions_json or "[]"),
                "counting_lines": json.loads(config.counting_lines_json or "[]"),
                "rules": json.loads(config.counting_rules_json or "[]"),
                "enabled_classes": parse_enabled_classes(
                    config.enabled_classes, legacy_config=is_legacy_config(config.model_name)),
                "confidence_threshold": config.confidence_threshold,
            }
        return camera_data, config_data
    finally:
        db.close()


def _start_camera(camera_id: int):
    loaded = _load_camera(camera_id)
    if not loaded:
        logger.warning("Cannot start missing camera %s", camera_id)
        return
    camera, config = loaded
    worker = worker_manager.start_camera(
        camera_id=camera["id"], camera_code=camera["code"], camera_name=camera["name"],
        site_id=camera["site_id"], source_type=camera["source_type"], stream_url=camera["stream_url"],
    )
    if config and worker:
        worker.update_config(**config)


def _bootstrap_camera_workers():
    while not stop_bootstrap.is_set():
        db = SessionLocal()
        try:
            camera_ids = [camera_id for (camera_id,) in db.query(Camera.id).filter(Camera.is_active == True).all()]
            active_camera_ids = set(camera_ids)
            for camera_id in list(worker_manager.get_all_health()):
                if camera_id not in active_camera_ids:
                    worker_manager.remove_camera(camera_id)
        except Exception:
            logger.exception("Could not read configured cameras during startup")
            camera_ids = []
        finally:
            db.close()
        for camera_id in camera_ids:
            if stop_bootstrap.is_set():
                break
            if worker_manager.get_worker(camera_id) is not None:
                continue
            try:
                _start_camera(camera_id)
            except Exception:
                logger.exception("Failed to initialize camera worker %s", camera_id)
        stop_bootstrap.wait(5)


def require_internal_service(x_internal_service_token: str = Header(default="")):
    if not x_internal_service_token or not hmac.compare_digest(
        x_internal_service_token, settings.INTERNAL_SERVICE_TOKEN
    ):
        raise HTTPException(status_code=403, detail="Internal service authentication failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global service_loop
    # Same automatic migration as the API (a database lock makes concurrent starts safe), so the
    # services can be started in any order after a deployment.
    from .db_migrations import run_migrations
    await asyncio.to_thread(run_migrations, "camera-ai")
    service_loop = asyncio.get_running_loop()
    stop_bootstrap.clear()
    worker_manager.register_event_listener(handle_vehicle_cross)
    worker_manager.register_health_listener(handle_camera_health)
    startup = threading.Thread(target=_bootstrap_camera_workers, name="camera-ai-bootstrap", daemon=True)
    startup.start()
    refiner_scheduler.start()
    yield
    refiner_scheduler.stop()
    stop_bootstrap.set()
    if startup.is_alive():
        startup.join(timeout=15)
    worker_manager.stop_all()
    db_tasks.shutdown(wait=True, cancel_futures=False)


app = FastAPI(title="PMS Camera and AI Service", version=settings.VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Internal-Service-Token"],
)


@app.get("/health")
def service_health():
    return {"service": "camera-ai", "status": "operational"}


@app.get("/internal/cameras", dependencies=[Depends(require_internal_service)])
def list_worker_health():
    return worker_manager.get_all_health()


@app.get("/internal/cameras/{camera_id}", dependencies=[Depends(require_internal_service)])
def get_worker_health(camera_id: int):
    health = worker_manager.get_all_health().get(camera_id)
    if health is None:
        return {"camera_id": camera_id, "stream_status": "Offline", "ai_status": "Stopped", "fps": 0, "reconnect_attempts": 0}
    return health


@app.post("/internal/cameras/{camera_id}/start", status_code=202, dependencies=[Depends(require_internal_service)])
def start_camera(camera_id: int, background_tasks: BackgroundTasks):
    if not _load_camera(camera_id):
        raise HTTPException(status_code=404, detail="Camera not found")
    background_tasks.add_task(_start_camera, camera_id)
    return {"message": "Camera and AI worker startup queued", "camera_id": camera_id}


@app.post("/internal/cameras/{camera_id}/stop", dependencies=[Depends(require_internal_service)])
def stop_camera(camera_id: int):
    if worker_manager.get_worker(camera_id) is None:
        return {"message": "Camera worker is already stopped", "camera_id": camera_id}
    worker_manager.stop_camera(camera_id)
    return {"message": "Camera and AI worker stopped", "camera_id": camera_id}


@app.post("/internal/cameras/{camera_id}/restart", status_code=202, dependencies=[Depends(require_internal_service)])
def restart_camera(camera_id: int, background_tasks: BackgroundTasks):
    if not _load_camera(camera_id):
        raise HTTPException(status_code=404, detail="Camera not found")
    worker_manager.stop_camera(camera_id)
    background_tasks.add_task(_start_camera, camera_id)
    return {"message": "Camera and AI worker restart queued", "camera_id": camera_id}


@app.post("/internal/cameras/{camera_id}/reload", status_code=202, dependencies=[Depends(require_internal_service)])
def reload_camera(camera_id: int, background_tasks: BackgroundTasks):
    if not _load_camera(camera_id):
        raise HTTPException(status_code=404, detail="Camera not found")
    worker_manager.remove_camera(camera_id)
    background_tasks.add_task(_start_camera, camera_id)
    return {"message": "Camera worker reload queued", "camera_id": camera_id}


@app.post("/internal/cameras/{camera_id}/config", dependencies=[Depends(require_internal_service)])
def update_camera_config(camera_id: int, payload: dict):
    worker_manager.update_camera_config(
        camera_id=camera_id,
        version=payload["version"],
        regions=payload.get("regions", []),
        counting_lines=payload.get("counting_lines", []),
        rules=payload.get("rules", []),
        enabled_classes=payload.get("enabled_classes"),
        confidence_threshold=payload.get("confidence_threshold"),
    )
    return {"message": "Camera AI configuration updated", "camera_id": camera_id}


def _worker_or_404(camera_id: int):
    worker = worker_manager.get_worker(camera_id)
    if not worker:
        raise HTTPException(status_code=503, detail="Camera worker is not active")
    return worker


def _authorized_worker(camera_id: int, mt: Optional[str], internal_token: str = ""):
    """ISO 27001 A.8.3: video and frames require a valid media token covering the camera's site.

    Service-to-service calls from the API (e.g. ticket evidence capture) use the internal token.
    """
    if internal_token and hmac.compare_digest(internal_token, settings.INTERNAL_SERVICE_TOKEN):
        return _worker_or_404(camera_id)
    payload = decode_media_token(mt)
    if not payload:
        raise HTTPException(status_code=401, detail="Valid media token required")
    worker = _worker_or_404(camera_id)
    if not media_token_allows_site(payload, getattr(worker, "site_id", None)):
        raise HTTPException(status_code=403, detail="You do not have access to this camera")
    return worker


async def _mjpeg_frames(camera_id: int, raw: bool = False):
    """Async MJPEG generator: holds no server thread between frames and only
    sends a frame when the camera has produced a new one."""
    min_interval = 1.0 / MJPEG_MAX_FPS
    last_seq = -1
    while True:
        worker = worker_manager.get_worker(camera_id)
        if not worker or not worker.running:
            return
        started = time.monotonic()
        if worker.frame_seq != last_seq:
            last_seq = worker.frame_seq
            frame = await asyncio.to_thread(worker.get_latest_frame_jpeg, raw, True)
            if frame:
                yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
        await asyncio.sleep(max(0.01, min_interval - (time.monotonic() - started)))


@app.get("/stream/{camera_id}")
def stream_camera(camera_id: int, raw: bool = False, mt: Optional[str] = Query(None)):
    _authorized_worker(camera_id, mt)
    return StreamingResponse(_mjpeg_frames(camera_id, raw), media_type="multipart/x-mixed-replace; boundary=frame")


@app.get("/stream/{camera_id}/frame")
def get_camera_frame(
    camera_id: int,
    raw: bool = False,
    mt: Optional[str] = Query(None),
    x_internal_service_token: str = Header(default=""),
):
    worker = _authorized_worker(camera_id, mt, x_internal_service_token)
    frame = worker.get_latest_frame_jpeg(raw=raw)
    if not frame:
        raise HTTPException(status_code=503, detail="Frame not available yet")
    return Response(content=frame, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/stream/{camera_id}/raw_frame")
def get_raw_camera_frame(camera_id: int, mt: Optional[str] = Query(None)):
    worker = _authorized_worker(camera_id, mt)
    frame = worker.get_latest_frame_jpeg(raw=True)
    if not frame:
        raise HTTPException(status_code=503, detail="Raw frame not available yet")
    return Response(content=frame, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, mt: Optional[str] = Query(None)):
    token_payload = decode_media_token(mt)
    if not token_payload:
        await websocket.close(code=4401)
        return
    await connections.connect(websocket, token_payload)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        connections.disconnect(websocket)
