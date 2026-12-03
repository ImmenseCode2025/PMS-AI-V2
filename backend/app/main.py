import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from .config import settings
from .security import SecurityMiddleware, retention_loop
from .database import SessionLocal, held_connections_report
from .db_migrations import run_migrations
from .seed_data import seed_database
from .services.pms_mysql_service import sync_pms_sites_to_local_db
from .services.site_pricing_service import site_pricing_sync_loop

from .routers import (
    auth,
    users,
    companies,
    sites,
    cameras,
    ai_config,
    monitoring,
    events,
    tickets,
    reconciliation,
    reports,
    alerts,
    audit,
    stream,
    site_pricing,
    media
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("pms_ai_main")

@asynccontextmanager
async def lifespan(app: FastAPI):
    # The API owns database initialization; camera and AI workers run in a separate process.
    # Bring the database up to date (tables, columns, indexes, versioned migrations).
    # Raises - and the API does not start - if the schema cannot be migrated safely.
    run_migrations(applied_by="api")

    db = SessionLocal()
    try:
        seed_database(db)
        sync_pms_sites_to_local_db(db)
    finally:
        db.close()

    # Site & vehicle-type pricing sync from the PMS public-info API (runs now, then every N minutes).
    tasks = []
    if settings.SITE_PRICING_SYNC_ENABLED:
        tasks.append(asyncio.create_task(site_pricing_sync_loop()))
    if settings.SNAPSHOT_RETENTION_DAYS > 0:
        tasks.append(asyncio.create_task(retention_loop()))

    yield

    for task in tasks:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Centralized, AI-powered video analytics platform for parking operators.",
    lifespan=lifespan,
    # A.8.9: no interactive API explorer in production.
    docs_url=None if settings.ENVIRONMENT == "production" else "/docs",
    redoc_url=None if settings.ENVIRONMENT == "production" else "/redoc",
    openapi_url=None if settings.ENVIRONMENT == "production" else "/openapi.json",
)

# A.8.20: only known browser origins may call the API (auth uses bearer tokens, not cookies).
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.add_middleware(SecurityMiddleware)


@app.exception_handler(PoolTimeoutError)
async def _db_pool_exhausted(request: Request, exc: PoolTimeoutError):
    # Every database connection is in use. Log who holds them (the cause), not just this
    # request (a victim), and answer quickly so the browser can retry on its next poll.
    logger.error("Database pool exhausted on %s %s. Holders:\n%s",
                 request.method, request.url.path, held_connections_report())
    return JSONResponse(status_code=503, content={"detail": "The server is busy. Please try again in a moment."})

# Snapshot evidence is served only with a valid media token (see routers/media.py).
app.include_router(media.router)

# Include Routers
app.include_router(auth.router, prefix=settings.API_V1_STR)
app.include_router(users.router, prefix=settings.API_V1_STR)
app.include_router(companies.router, prefix=settings.API_V1_STR)
app.include_router(sites.router, prefix=settings.API_V1_STR)
app.include_router(cameras.router, prefix=settings.API_V1_STR)
app.include_router(ai_config.router, prefix=settings.API_V1_STR)
app.include_router(monitoring.router, prefix=settings.API_V1_STR)
app.include_router(events.router, prefix=settings.API_V1_STR)
app.include_router(tickets.router, prefix=settings.API_V1_STR)
app.include_router(reconciliation.router, prefix=settings.API_V1_STR)
app.include_router(reports.router, prefix=settings.API_V1_STR)
app.include_router(alerts.router, prefix=settings.API_V1_STR)
app.include_router(audit.router, prefix=settings.API_V1_STR)
app.include_router(stream.router, prefix=settings.API_V1_STR)
app.include_router(site_pricing.router, prefix=settings.API_V1_STR)

@app.get("/")
def root():
    return {
        "system": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "status": "Operational",
        "docs": "/docs"
    }
