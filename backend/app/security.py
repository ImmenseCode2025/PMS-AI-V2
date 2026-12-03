"""HTTP-level security controls (ISO 27001 A.8.9, A.8.15, A.8.20, A.8.10)."""
import asyncio
import logging
import time
from datetime import datetime, timedelta

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from .config import SNAPSHOTS_DIR, settings
from .request_context import client_ip_var, request_label_var, resolve_client_ip

logger = logging.getLogger("security")

_DOC_PATHS = ("/docs", "/redoc", "/openapi.json")


class SecurityMiddleware(BaseHTTPMiddleware):
    """Records the client IP for audit logging and adds defensive response headers."""

    async def dispatch(self, request: Request, call_next):
        token = client_ip_var.set(resolve_client_ip(request))
        label_token = request_label_var.set(f"{request.method} {request.url.path}"[:120])
        started = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            client_ip_var.reset(token)
            request_label_var.reset(label_token)

        headers = response.headers
        # Time spent inside the API (excludes the proxy and the network), shown in the
        # browser's DevTools > Network > Timing. Separates slow code from a slow proxy hop.
        headers["Server-Timing"] = f"app;dur={(time.perf_counter() - started) * 1000:.1f}"
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("X-Frame-Options", "DENY")
        headers.setdefault("Referrer-Policy", "no-referrer")
        headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        if not request.url.path.startswith(_DOC_PATHS):
            # The API returns data only; nothing should execute or be framed.
            headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if request.url.path.startswith("/api/") or request.url.path.startswith("/snapshots"):
            headers.setdefault("Cache-Control", "no-store")
        forwarded_proto = request.headers.get("x-forwarded-proto", "")
        if request.url.scheme == "https" or forwarded_proto == "https":
            headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response


def purge_expired_snapshots() -> int:
    """Deletes snapshot evidence files older than SNAPSHOT_RETENTION_DAYS. Returns files removed."""
    days = settings.SNAPSHOT_RETENTION_DAYS
    if days <= 0:
        return 0
    cutoff = time.time() - days * 86400
    removed = 0
    for path in SNAPSHOTS_DIR.glob("*"):
        try:
            if path.is_file() and path.stat().st_mtime < cutoff:
                path.unlink()
                removed += 1
        except OSError as exc:
            logger.warning("Could not delete expired snapshot %s: %s", path.name, exc)
    return removed


async def retention_loop():
    """Runs the retention purge once a day."""
    from .database import SessionLocal
    from .services.audit_service import log_audit_event

    while True:
        try:
            removed = await asyncio.to_thread(purge_expired_snapshots)
            if removed:
                db = SessionLocal()
                try:
                    log_audit_event(db, "DATA_RETENTION_PURGE", "Snapshot",
                                    details={"files_removed": removed,
                                             "retention_days": settings.SNAPSHOT_RETENTION_DAYS},
                                    ip_address="system")
                finally:
                    db.close()
                logger.info("Retention purge removed %d snapshot files", removed)
        except Exception:
            logger.exception("Snapshot retention purge failed")
        await asyncio.sleep(24 * 3600)
