import logging
import os
import threading
import time

from sqlalchemy import create_engine, event
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from .config import settings
from .request_context import request_label_var

logger = logging.getLogger("database")

_is_sqlite = settings.DATABASE_URL.startswith("sqlite")
connect_args = {"check_same_thread": False} if _is_sqlite else {}
# Several browsers poll the API every few seconds; the default pool (5 + 10 overflow) made
# requests queue for a connection. recycle stays under MySQL's default 8 h wait_timeout.
# pool_timeout: how long a request waits for a free connection before failing with 503
# (was SQLAlchemy's 30 s, which made a busy server look hung).
pool_args = {} if _is_sqlite else {
    "pool_size": int(os.getenv("DB_POOL_SIZE", "10")),
    "max_overflow": int(os.getenv("DB_MAX_OVERFLOW", "20")),
    "pool_timeout": float(os.getenv("DB_POOL_TIMEOUT", "10")),
    "pool_recycle": 3600,
}

engine = create_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True,
    **pool_args,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# --------------------------------------------------------------------------- #
# Connection-pool diagnostics: which request holds each connection, and for how long.
# --------------------------------------------------------------------------- #
SLOW_HOLD_SECONDS = float(os.getenv("DB_SLOW_HOLD_SECONDS", "5"))
_held = {}  # id(connection record) -> (request label, thread name, checkout time)
_held_lock = threading.Lock()


@event.listens_for(engine, "checkout")
def _on_checkout(dbapi_connection, connection_record, connection_proxy):
    with _held_lock:
        _held[id(connection_record)] = (request_label_var.get(), threading.current_thread().name, time.monotonic())


@event.listens_for(engine, "checkin")
def _on_checkin(dbapi_connection, connection_record):
    with _held_lock:
        entry = _held.pop(id(connection_record), None)
    if entry:
        held_for = time.monotonic() - entry[2]
        if held_for >= SLOW_HOLD_SECONDS:
            logger.warning("Database connection held %.1f s by %s (thread %s)", held_for, entry[0], entry[1])


def held_connections_report(limit: int = 40) -> str:
    """Who holds pool connections right now, longest first."""
    now = time.monotonic()
    with _held_lock:
        rows = sorted(_held.values(), key=lambda e: e[2])
    lines = [f"  {now - started:7.1f} s  {label}  (thread {thread})" for label, thread, started in rows[:limit]]
    status = engine.pool.status() if hasattr(engine.pool, "status") else ""
    return f"{len(rows)} connection(s) checked out. {status}\n" + "\n".join(lines)
