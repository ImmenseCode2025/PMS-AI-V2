"""Runs refiner training every TYPE_REFINER_TRAIN_HOURS in a child process.

Training runs in its own process so a crash or memory spike cannot take the
camera workers down. The schedule follows the last run's time on disk, so a
server restart neither repeats a recent run nor postpones a due one.
"""
import json
import logging
import subprocess
import sys
import threading
from datetime import datetime, timedelta
from pathlib import Path

from ..config import settings, BASE_DIR
from .type_refiner import STATUS_PATH

logger = logging.getLogger("refiner_scheduler")

_stop = threading.Event()
_thread = None
_run_lock = threading.Lock()
TRAINING_TIMEOUT_SECONDS = 3600


def _last_run() -> datetime:
    try:
        status = json.loads(STATUS_PATH.read_text(encoding="utf-8"))
        last = datetime.fromisoformat(status.get("finished_at") or status["started_at"])
        # A check that found nothing new keeps the run's finished_at and adds checked_at.
        if status.get("checked_at"):
            last = max(last, datetime.fromisoformat(status["checked_at"]))
        return last
    except (OSError, ValueError, KeyError, TypeError):
        return datetime.min


def run_training_now(force: bool = False) -> bool:
    """Run one training pass in a child process; False if one is already running."""
    if not _run_lock.acquire(blocking=False):
        return False
    try:
        cmd = [sys.executable, "-m", "app.ai_engine.refiner_training"] + (["--force"] if force else [])
        logger.info("Starting vehicle type refiner training")
        proc = subprocess.run(cmd, cwd=str(BASE_DIR), capture_output=True, text=True,
                              timeout=TRAINING_TIMEOUT_SECONDS)
        try:
            status = json.loads(STATUS_PATH.read_text(encoding="utf-8"))
            logger.info("Type refiner training: %s. %s", status.get("result"), status.get("reason", ""))
        except (OSError, ValueError):
            logger.warning("Type refiner training exited %s: %s", proc.returncode, (proc.stderr or "")[-2000:])
        return True
    except subprocess.TimeoutExpired:
        logger.error("Type refiner training took over %s s and was stopped", TRAINING_TIMEOUT_SECONDS)
        return True
    except Exception:
        logger.exception("Could not run type refiner training")
        return True
    finally:
        _run_lock.release()


def _loop():
    interval = timedelta(hours=settings.TYPE_REFINER_TRAIN_HOURS)
    # Give the cameras a few minutes to start before the first possible run.
    if _stop.wait(300):
        return
    while not _stop.is_set():
        if datetime.utcnow() - _last_run() >= interval:
            run_training_now()
        _stop.wait(600)


def start():
    global _thread
    if not settings.TYPE_REFINER_ENABLED or _thread is not None:
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="type-refiner-training", daemon=True)
    _thread.start()
    logger.info("Vehicle type refiner training scheduled every %s h", settings.TYPE_REFINER_TRAIN_HOURS)


def stop():
    global _thread
    _stop.set()
    _thread = None
