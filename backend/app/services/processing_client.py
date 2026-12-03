"""HTTP client for the isolated camera and AI processing service."""
import json
import logging
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from fastapi import HTTPException

from ..config import settings

logger = logging.getLogger("processing_client")

# Calls go to a private address: skip the system proxy (on Windows, looking it up reads the
# registry on every request, and a configured proxy could intercept 127.0.0.1).
_opener = build_opener(ProxyHandler({}))


def _request(path: str, method: str = "GET", payload=None, timeout: float = 1.5, raw: bool = False):
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = Request(
        f"{settings.CAMERA_AI_SERVICE_URL}{path}",
        data=body,
        method=method,
        headers={
            "Content-Type": "application/json",
            "X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN,
        },
    )
    try:
        with _opener.open(request, timeout=timeout) as response:
            content = response.read()
            return content if raw else json.loads(content.decode("utf-8"))
    except HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode("utf-8")).get("detail", "Camera and AI service request failed")
        except Exception:
            detail = "Camera and AI service request failed"
        raise HTTPException(status_code=exc.code, detail=detail) from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise HTTPException(status_code=503, detail="Camera and AI service is unavailable") from exc


def processing_request(path: str, method: str = "GET", payload=None, timeout: float = 1.5):
    return _request(path, method, payload, timeout)


def processing_bytes(path: str, timeout: float = 5.0):
    return _request(path, timeout=timeout, raw=True)


# Camera health is read by endpoints the dashboard polls every few seconds. Asking the camera
# service inside each request made every one of them wait for it (up to the timeout when it is
# busy running AI or not running at all). A background thread refreshes a shared copy instead,
# and requests read that copy without waiting.
HEALTH_REFRESH_SECONDS = 2.0
HEALTH_STALE_SECONDS = 10.0  # older than this (service down/hung): report no health
_health = {"data": {}, "at": 0.0}
_health_lock = threading.Lock()
_health_thread = None


def _refresh_health_once(timeout: float = 2.0) -> None:
    try:
        data = processing_request("/internal/cameras", timeout=timeout)
    except HTTPException:
        return
    with _health_lock:
        _health["data"] = data if isinstance(data, dict) else {}
        _health["at"] = time.monotonic()


def _health_loop() -> None:
    was_down = False
    while True:
        started = time.monotonic()
        _refresh_health_once()
        down = time.monotonic() - _health["at"] > HEALTH_STALE_SECONDS
        if down != was_down:
            (logger.warning if down else logger.info)(
                "Camera and AI service health %s", "unavailable" if down else "available again")
            was_down = down
        time.sleep(max(0.2, HEALTH_REFRESH_SECONDS - (time.monotonic() - started)))


def get_processing_health():
    global _health_thread
    if _health_thread is None:
        with _health_lock:
            if _health_thread is None:
                _health_thread = threading.Thread(target=_health_loop, name="processing-health", daemon=True)
                _health_thread.start()
    with _health_lock:
        if time.monotonic() - _health["at"] > HEALTH_STALE_SECONDS:
            return {}
        return _health["data"]
