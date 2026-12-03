"""Per-request context (client IP) so audit records capture the real source of each action."""
from contextvars import ContextVar

from starlette.requests import Request

from .config import settings

client_ip_var: ContextVar[str] = ContextVar("client_ip", default="127.0.0.1")
# "GET /api/v1/tickets" for the request being handled; "background" outside requests.
request_label_var: ContextVar[str] = ContextVar("request_label", default="background")


def resolve_client_ip(request: Request) -> str:
    if settings.TRUST_PROXY_HEADERS:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",")[0].strip()[:50]
        real_ip = request.headers.get("x-real-ip", "")
        if real_ip:
            return real_ip.strip()[:50]
    return (request.client.host if request.client else "unknown")[:50]


def current_client_ip() -> str:
    return client_ip_var.get()
