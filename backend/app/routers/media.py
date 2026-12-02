"""Authenticated access to snapshot evidence (replaces the former public /snapshots static mount)."""
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..config import SNAPSHOTS_DIR
from ..database import get_db
from ..models.ticket import ParkingTicket
from ..models.vehicle_event import VehicleEvent
from ..services.auth_service import decode_media_token, media_token_allows_site

router = APIRouter(tags=["Media"])

_SAFE_NAME = re.compile(r"^[A-Za-z0-9_.\-]{1,200}$")


@router.get("/snapshots/{filename}")
def get_snapshot(filename: str, mt: Optional[str] = Query(None), db: Session = Depends(get_db)):
    payload = decode_media_token(mt)
    if not payload:
        raise HTTPException(status_code=401, detail="Valid media token required")
    if not _SAFE_NAME.match(filename) or filename.startswith("."):
        raise HTTPException(status_code=404, detail="Snapshot not found")

    path = (SNAPSHOTS_DIR / filename).resolve()
    if path.parent != SNAPSHOTS_DIR.resolve() or not path.is_file():
        raise HTTPException(status_code=404, detail="Snapshot not found")

    # Site-scoped users may only open evidence belonging to their sites.
    if payload.get("sites") is not None:
        url = f"/snapshots/{filename}"
        site_id = (
            db.query(ParkingTicket.site_id).filter(ParkingTicket.snapshot_url == url).limit(1).scalar()
            or db.query(VehicleEvent.site_id).filter(VehicleEvent.snapshot_url == url).limit(1).scalar()
        )
        if not media_token_allows_site(payload, site_id):
            raise HTTPException(status_code=403, detail="You do not have access to this snapshot")

    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
