"""Second-stage vehicle type classifier trained on the site's own corrections.

YOLOE confuses vehicles it was never trained on (close-up rickshaws read as
vans, boxy small cars as vans). Operators correct those in the app; the
corrections become labelled crops (see services/classification_service.py), and
refiner_training.py trains a small image classifier on them every few hours.
A trained model is only published here if it beat the detector on held-out
examples.

At run time the refiner re-decides the type of each detection whose class it
was trained on (e.g. car / van / rickshaw), from a crop of the vehicle. It is
picked up from disk without a restart, and does nothing until a model exists.
"""
import json
import logging
import os
import threading
import time
from typing import List, Optional, Sequence

import numpy as np

from ..config import settings, TYPE_REFINER_DIR
from ..vehicle_classes import normalize_class

logger = logging.getLogger("type_refiner")

MODEL_PATH = TYPE_REFINER_DIR / "type_refiner.pt"
META_PATH = TYPE_REFINER_DIR / "type_refiner.json"
STATUS_PATH = TYPE_REFINER_DIR / "training_status.json"

# Crops are padded the same way at count time (saved for labelling) and at
# inference, so the classifier sees what it was trained on.
CROP_PAD = 0.15
MIN_CROP_PX = 24
RELOAD_CHECK_SECONDS = 60


def pad_crop(frame: np.ndarray, bbox_px: Sequence[float], pad: float = CROP_PAD) -> Optional[np.ndarray]:
    """Crop a pixel box from a frame with `pad` of the box size added on each side."""
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = (float(v) for v in bbox_px)
    px, py = (x2 - x1) * pad, (y2 - y1) * pad
    x1, y1 = max(0, int(x1 - px)), max(0, int(y1 - py))
    x2, y2 = min(w, int(x2 + px)), min(h, int(y2 + py))
    if x2 - x1 < MIN_CROP_PX or y2 - y1 < MIN_CROP_PX:
        return None
    return frame[y1:y2, x1:x2]


class TypeRefiner:
    def __init__(self):
        self._lock = threading.Lock()
        self._model = None
        self._classes: List[str] = []
        self._mtime = None
        self._checked = 0.0

    def _maybe_reload(self):
        now = time.time()
        if now - self._checked < RELOAD_CHECK_SECONDS:
            return
        self._checked = now
        try:
            mtime = MODEL_PATH.stat().st_mtime if MODEL_PATH.is_file() else None
        except OSError:
            mtime = None
        if mtime == self._mtime:
            return
        self._mtime = mtime
        if mtime is None:
            self._model, self._classes = None, []
            return
        try:
            from ultralytics import YOLO
            meta = json.loads(META_PATH.read_text(encoding="utf-8"))
            model = YOLO(str(MODEL_PATH), task="classify")
            self._model, self._classes = model, list(meta["classes"])
            logger.info("Vehicle type refiner loaded (%s, trained %s, held-out accuracy %.0f%%)",
                        "/".join(self._classes), meta.get("trained_at"), 100 * meta.get("accuracy", 0))
        except Exception:
            logger.exception("Could not load the vehicle type refiner; detections are not refined")
            self._model, self._classes = None, []

    @property
    def classes(self) -> List[str]:
        return self._classes

    def classify_crop(self, crop: np.ndarray, current_class: str, enabled: set) -> Optional[tuple]:
        """Decide the type of one counted vehicle from its crop (the same padded crop
        that is saved for training). Returns (new_class, confidence) when the model is
        confident enough and the type is enabled, otherwise None (keep current_class).
        Only types the model was trained on are re-decided (car/van/rickshaw)."""
        if not settings.TYPE_REFINER_ENABLED or crop is None:
            return None
        with self._lock:
            self._maybe_reload()
            model, classes = self._model, self._classes
        if model is None or current_class not in classes:
            return None
        try:
            kwargs = {"verbose": False, "imgsz": settings.TYPE_REFINER_IMGSZ}
            if settings.AI_DEVICE:
                kwargs["device"] = settings.AI_DEVICE
            r = model([crop], **kwargs)[0]
        except Exception as e:
            logger.error("Type refiner inference error: %s", e)
            return None
        names = r.names
        top = int(r.probs.top1)
        new_class = normalize_class(names[top]) or names[top]
        conf = float(r.probs.top1conf)
        if conf >= settings.TYPE_REFINER_MIN_CONF and new_class in enabled:
            return new_class, conf
        return None

    def refine(self, frame: np.ndarray, detections: List[dict], enabled: set) -> None:
        """Replace the class of refinable detections in place (bbox normalized 0-1).
        Used per frame only when TYPE_REFINER_PER_FRAME is on; by default the type is
        decided once, when the vehicle is counted (classify_crop)."""
        if not settings.TYPE_REFINER_ENABLED:
            return
        with self._lock:
            self._maybe_reload()
            model, classes = self._model, self._classes
        if model is None:
            return
        h, w = frame.shape[:2]
        picked, crops = [], []
        for det in detections:
            if det["class"] not in classes:
                continue
            x1, y1, x2, y2 = det["bbox"]
            crop = pad_crop(frame, (x1 * w, y1 * h, x2 * w, y2 * h))
            if crop is not None:
                picked.append(det)
                crops.append(crop)
        if not crops:
            return
        try:
            kwargs = {"verbose": False, "imgsz": settings.TYPE_REFINER_IMGSZ}
            if settings.AI_DEVICE:
                kwargs["device"] = settings.AI_DEVICE
            results = model(crops, **kwargs)
        except Exception as e:
            logger.error("Type refiner inference error: %s", e)
            return
        for det, r in zip(picked, results):
            names = r.names
            top = int(r.probs.top1)
            new_class = names[top] if isinstance(names, dict) else names[top]
            # A model trained before a type merge may still name the old type ("suv" -> "car").
            new_class = normalize_class(new_class) or new_class
            if float(r.probs.top1conf) >= settings.TYPE_REFINER_MIN_CONF and new_class in enabled:
                det["class"] = new_class


_refiner: Optional[TypeRefiner] = None
_refiner_lock = threading.Lock()


def get_refiner() -> TypeRefiner:
    global _refiner
    with _refiner_lock:
        if _refiner is None:
            _refiner = TypeRefiner()
        return _refiner


def read_status() -> dict:
    """Last training run and the model in use, for the API."""
    out = {"enabled": settings.TYPE_REFINER_ENABLED,
           "interval_hours": settings.TYPE_REFINER_TRAIN_HOURS}
    for key, path in (("last_run", STATUS_PATH), ("active_model", META_PATH)):
        try:
            out[key] = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            out[key] = None
    if not MODEL_PATH.is_file():
        out["active_model"] = None
    return out
