from typing import Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Query
from fastapi.responses import RedirectResponse

from ..config import settings

router = APIRouter(prefix="/stream", tags=["Video Stream Delivery"])


def _target(path: str, raw: bool, mt: Optional[str]) -> str:
    # The camera/AI service enforces the media token (and its site scope) itself.
    params = {k: v for k, v in (("raw", "true" if raw else None), ("mt", mt)) if v}
    query = f"?{urlencode(params)}" if params else ""
    return f"{settings.CAMERA_AI_PUBLIC_URL}{path}{query}"


@router.get("/{camera_id}")
def live_camera_stream(camera_id: int, raw: bool = False, mt: Optional[str] = Query(None)):
    return RedirectResponse(_target(f"/stream/{camera_id}", raw, mt), status_code=307)


@router.get("/{camera_id}/frame")
def get_single_frame(camera_id: int, raw: bool = False, mt: Optional[str] = Query(None)):
    return RedirectResponse(_target(f"/stream/{camera_id}/frame", raw, mt), status_code=307)


@router.get("/{camera_id}/raw_frame")
def get_raw_frame(camera_id: int, mt: Optional[str] = Query(None)):
    return RedirectResponse(_target(f"/stream/{camera_id}/raw_frame", False, mt), status_code=307)
