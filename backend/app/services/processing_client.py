"""HTTP client for the isolated camera and AI processing service."""
import json
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException

from ..config import settings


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
        with urlopen(request, timeout=timeout) as response:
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


def get_processing_health():
    try:
        return processing_request("/internal/cameras", timeout=0.6)
    except HTTPException:
        return {}
