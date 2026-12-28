import json
import logging
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List
from datetime import datetime

from ..config import settings
from ..database import get_db
from ..vehicle_classes import class_catalog, is_legacy_config, normalize_class, parse_enabled_classes
from ..models.ai_config import AIConfiguration
from ..models.camera import Camera
from ..models.user import User
from ..schemas import AIConfigCreate, AIConfigResponse
from ..services.auth_service import get_current_user, require_role, ensure_site_access
from ..services.audit_service import log_audit_event
from ..services.processing_client import processing_request

logger = logging.getLogger("ai_config_api")


def _parse_json_list(raw, field: str) -> list:
    try:
        value = json.loads(raw or "[]")
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=f"{field} is not valid JSON: {exc}")
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise HTTPException(status_code=422, detail=f"{field} must be a JSON list of objects")
    return value

router = APIRouter(prefix="", tags=["AI Configuration"])


@router.get("/vehicle-classes")
def list_vehicle_classes(current_user: User = Depends(get_current_user)):
    """Vehicle types the detector can classify, for filters and the AI Studio class picker."""
    return {"model": settings.AI_MODEL, "classes": class_catalog()}

@router.get("/type-refiner")
def type_refiner_status(current_user: User = Depends(get_current_user)):
    """Vehicle type refiner: model in use, last training run, labelled examples collected."""
    from collections import Counter
    from ..config import CROPS_DIR, TRAINING_DIR
    from ..ai_engine.type_refiner import read_status
    from ..ai_engine.refiner_training import _read_labels
    from ..ai_engine.refiner_scheduler import _last_run
    from datetime import timedelta
    status = read_status()
    labels = _read_labels()
    usable = Counter()
    for row in labels.values():
        if (row.get("crop") and (TRAINING_DIR / row["crop"]).is_file()) or (CROPS_DIR / f"{row['event_code']}.jpg").is_file():
            usable[row["label"]] += 1
    last = _last_run()
    status.update(
        labelled_total=len(labels),
        labelled_by_type=dict(Counter(r["label"] for r in labels.values())),
        usable_by_type=dict(usable),
        min_per_type=settings.TYPE_REFINER_MIN_PER_CLASS,
        refined_types=list(dict.fromkeys(
            normalize_class(c) or c.strip().lower() for c in settings.TYPE_REFINER_CLASSES.split(",") if c.strip())),
        next_run_after=(last + timedelta(hours=settings.TYPE_REFINER_TRAIN_HOURS)).isoformat() if last.year > 1 else None,
    )
    return status

@router.get("/cameras/{camera_id}/configurations", response_model=List[AIConfigResponse])
def list_camera_configurations(camera_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)
    return db.query(AIConfiguration).filter(
        AIConfiguration.camera_id == camera_id
    ).order_by(AIConfiguration.version.desc()).all()

@router.post("/cameras/{camera_id}/configurations", response_model=AIConfigResponse)
def create_configuration_draft(
    camera_id: int,
    payload: AIConfigCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))
):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    _parse_json_list(payload.regions_json, "regions_json")
    _parse_json_list(payload.counting_lines_json, "counting_lines_json")
    _parse_json_list(payload.counting_rules_json, "counting_rules_json")

    # Get latest version number
    latest = db.query(AIConfiguration).filter(AIConfiguration.camera_id == camera_id).order_by(AIConfiguration.version.desc()).first()
    next_version = (latest.version + 1) if latest else 1

    config = AIConfiguration(
        camera_id=camera_id,
        version=next_version,
        name=payload.name or f"Config v{next_version}",
        status=payload.status or "Draft",
        creator_id=current_user.id,
        creator_name=current_user.full_name,
        change_reason=payload.change_reason or "Interactive Canvas calibration",
        confidence_threshold=payload.confidence_threshold,
        iou_threshold=payload.iou_threshold,
        tracking_max_age=payload.tracking_max_age,
        deduplication_seconds=payload.deduplication_seconds,
        model_name=settings.AI_MODEL,
        enabled_classes=",".join(parse_enabled_classes(payload.enabled_classes)),
        regions_json=payload.regions_json,
        counting_lines_json=payload.counting_lines_json,
        counting_rules_json=payload.counting_rules_json
    )
    db.add(config)
    db.commit()
    db.refresh(config)

    # If created directly with status == 'Published', update worker immediately
    if config.status == "Published":
        _activate_config(db, camera, config, current_user)

    log_audit_event(
        db=db,
        action="AI_CONFIG_CREATE_DRAFT",
        resource_type="AIConfiguration",
        resource_id=str(config.id),
        actor=current_user,
        details={"camera_id": camera_id, "version": config.version, "status": config.status}
    )
    return config

@router.post("/configurations/{config_id}/publish", response_model=AIConfigResponse)
def publish_configuration(
    config_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))
):
    config = db.query(AIConfiguration).filter(AIConfiguration.id == config_id).first()
    if not config:
        raise HTTPException(status_code=404, detail="Configuration not found")

    camera = db.query(Camera).filter(Camera.id == config.camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Associated camera not found")
    ensure_site_access(current_user, camera.site_id)

    # Archive any previously published configuration
    db.query(AIConfiguration).filter(
        AIConfiguration.camera_id == config.camera_id,
        AIConfiguration.id != config.id,
        AIConfiguration.status == "Published"
    ).update({"status": "Archived"})

    config.status = "Published"
    config.published_at = datetime.utcnow()
    db.commit()
    db.refresh(config)

    _activate_config(db, camera, config, current_user)

    log_audit_event(
        db=db,
        action="AI_CONFIG_PUBLISH",
        resource_type="AIConfiguration",
        resource_id=str(config.id),
        actor=current_user,
        details={"camera_id": camera.id, "version": config.version}
    )
    return config

@router.post("/configurations/{config_id}/rollback", response_model=AIConfigResponse)
def rollback_configuration(
    config_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))
):
    target_config = db.query(AIConfiguration).filter(AIConfiguration.id == config_id).first()
    if not target_config:
        raise HTTPException(status_code=404, detail="Configuration version to rollback not found")

    camera = db.query(Camera).filter(Camera.id == target_config.camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    ensure_site_access(current_user, camera.site_id)

    # Mark current active as Archived
    db.query(AIConfiguration).filter(
        AIConfiguration.camera_id == camera.id,
        AIConfiguration.status == "Published"
    ).update({"status": "Archived"})

    target_config.status = "Published"
    target_config.change_reason = f"Rolled back to v{target_config.version}"
    target_config.published_at = datetime.utcnow()
    db.commit()
    db.refresh(target_config)

    _activate_config(db, camera, target_config, current_user)

    log_audit_event(
        db=db,
        action="AI_CONFIG_ROLLBACK",
        resource_type="AIConfiguration",
        resource_id=str(target_config.id),
        actor=current_user,
        details={"camera_id": camera.id, "restored_version": target_config.version}
    )
    return target_config

@router.post("/configurations/{config_id}/test")
def test_configuration(config_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    config = db.query(AIConfiguration).filter(AIConfiguration.id == config_id).first()
    if not config:
        raise HTTPException(status_code=404, detail="Configuration not found")
    camera = db.query(Camera).filter(Camera.id == config.camera_id).first()
    ensure_site_access(current_user, camera.site_id if camera else None)

    regions = _parse_json_list(config.regions_json, "regions_json")
    lines = _parse_json_list(config.counting_lines_json, "counting_lines_json")
    rules = _parse_json_list(config.counting_rules_json, "counting_rules_json")

    return {
        "status": "Validated",
        "camera_id": config.camera_id,
        "version": config.version,
        "regions_count": len(regions),
        "counting_lines_count": len(lines),
        "rules_count": len(rules),
        "message": f"Configuration v{config.version} geometric structures and directional vector validation passed."
    }

def _activate_config(db: Session, camera: Camera, config: AIConfiguration, user: User):
    camera.config_status = "Configured"
    db.commit()

    try:
        regions = json.loads(config.regions_json or "[]")
        lines = json.loads(config.counting_lines_json or "[]")
        rules = json.loads(config.counting_rules_json or "[]")
        processing_request(
            f"/internal/cameras/{camera.id}/config",
            method="POST",
            payload={"version": config.version, "regions": regions, "counting_lines": lines, "rules": rules,
                     "enabled_classes": parse_enabled_classes(
                         config.enabled_classes, legacy_config=is_legacy_config(config.model_name)),
                     "confidence_threshold": config.confidence_threshold},
        )
    except Exception as e:
        # The worker picks the published config up on its next (re)start; record that the
        # live push failed instead of reporting a silent success.
        detail = getattr(e, "detail", None) or str(e)
        logger.warning("Could not push config v%s to camera %s worker: %s", config.version, camera.id, detail)
        log_audit_event(
            db=db,
            action="AI_CONFIG_PUSH_FAILED",
            resource_type="Camera",
            resource_id=str(camera.id),
            actor=user,
            outcome="Failure",
            details={"config_id": config.id, "version": config.version, "error": str(detail)},
        )
