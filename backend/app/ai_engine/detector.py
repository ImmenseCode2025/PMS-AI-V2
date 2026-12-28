import logging
import threading
import numpy as np
from typing import Dict, Iterable, List, Optional, Tuple

from ..config import settings
from ..vehicle_classes import (
    COCO_CLASS_MAP, DEFAULT_ENABLED_CLASSES, PROMPT_TO_CLASS, YOLOE_PROMPTS,
)
from .type_refiner import get_refiner

logger = logging.getLogger("ai_detector")

# One model instance is shared by every camera worker. Loading a model per
# camera multiplied memory use, and running several inferences in parallel on
# CPU oversubscribes the cores (each torch call already uses many threads),
# which made every camera slower. Inference is serialized with a lock because
# Ultralytics predictors are not thread-safe.
#
# The model is loaded once with the full vehicle prompt list; each camera's
# enabled classes are applied after inference, so cameras with different class
# filters still share one model.


class _LoadedModel:
    def __init__(self, model, kind: str, name: str):
        self.model = model
        self.kind = kind            # "yoloe" (prompt index -> class) or "coco"
        self.name = name
        self.lock = threading.Lock()

    def class_for(self, cls_id: int) -> Optional[str]:
        if self.kind == "yoloe":
            return PROMPT_TO_CLASS[cls_id] if 0 <= cls_id < len(PROMPT_TO_CLASS) else None
        return COCO_CLASS_MAP.get(cls_id)


_shared: Optional[_LoadedModel] = None
_shared_loaded = False
_registry_lock = threading.Lock()


def _load_yoloe(name: str):
    from ultralytics import YOLOE
    model = YOLOE(name)
    # Text embeddings for the prompts are computed once here (needs the text encoder).
    model.set_classes(YOLOE_PROMPTS)
    return model


def _load_coco(name: str):
    from ultralytics import YOLO
    return YOLO(name)


def _get_shared_model() -> Optional[_LoadedModel]:
    global _shared, _shared_loaded
    with _registry_lock:
        if _shared_loaded:
            return _shared
        _shared_loaded = True
        try:
            import torch
            # Leave CPU for the API, MySQL and the web server (torch defaults to every core).
            torch.set_num_threads(settings.AI_TORCH_THREADS)
            device = settings.AI_DEVICE or ("cuda:0" if torch.cuda.is_available() else "cpu")
        except Exception as e:
            logger.warning(f"PyTorch is not available ({e}). Using integrated CV detection mode.")
            return None

        attempts: List[Tuple[str, str]] = []
        primary = settings.AI_MODEL
        attempts.append(("yoloe" if "yoloe" in primary.lower() else "coco", primary))
        if settings.AI_FALLBACK_MODEL and settings.AI_FALLBACK_MODEL != primary:
            attempts.append(("coco", settings.AI_FALLBACK_MODEL))

        for kind, name in attempts:
            try:
                logger.info("Loading %s detection model: %s", kind.upper(), name)
                model = _load_yoloe(name) if kind == "yoloe" else _load_coco(name)
                _shared = _LoadedModel(model, kind, name)
                break
            except Exception as e:
                logger.error("Could not load detection model %s: %s", name, e)

        if _shared is None:
            logger.warning("No detection model could be loaded. Using integrated CV detection mode.")
            return None
        if _shared.kind == "coco":
            logger.warning("Running the COCO fallback model %s: only car, bike, van (COCO bus) and truck "
                           "are detected (no rickshaw).", _shared.name)
        logger.info("Detection model %s loaded. Device: %s, CPU threads: %s, max FPS per camera: %s",
                    _shared.name, device, settings.AI_TORCH_THREADS, settings.AI_MAX_FPS)
        if device == "cpu":
            logger.warning("The detector is running on the CPU. With several cameras this can slow the whole "
                           "server; lower AI_MAX_FPS, use a smaller AI_MODEL, or use a GPU with a CUDA build "
                           "of PyTorch.")
        return _shared


class VehicleDetector:
    def __init__(self, conf_thresh: float = 0.45):
        self.conf_thresh = conf_thresh
        self.enabled_classes = set(DEFAULT_ENABLED_CLASSES)
        self._loaded = _get_shared_model()
        self.is_loaded = self._loaded is not None
        self.model_name = self._loaded.name if self._loaded else None

    def configure(self, enabled_classes: Optional[Iterable[str]] = None, conf_thresh: Optional[float] = None):
        if enabled_classes is not None:
            self.enabled_classes = set(enabled_classes)
        if conf_thresh is not None:
            self.conf_thresh = min(0.95, max(0.05, float(conf_thresh)))

    def detect(self, frame: np.ndarray, synthetic_detections: List[Dict] = None) -> List[Dict]:
        """
        Detect vehicles in frame.
        Returns list of {'bbox': [x1, y1, x2, y2], 'class': str, 'conf': float} (normalized 0-1)
        """
        enabled = self.enabled_classes
        # If synthetic detections were provided directly from the synthetic video generator, use them
        if synthetic_detections is not None and len(synthetic_detections) > 0:
            return [d for d in synthetic_detections if d.get("class") in enabled]

        loaded = self._loaded
        if loaded is None or frame is None or not enabled:
            return []

        h, w = frame.shape[:2]
        detections = []
        try:
            kwargs = {"conf": self.conf_thresh, "verbose": False}
            if settings.AI_DEVICE:
                kwargs["device"] = settings.AI_DEVICE
            if loaded.kind == "yoloe":
                # Synonym prompts ("car", "sedan", "taxi") overlap on one vehicle;
                # class-agnostic NMS keeps a single box per vehicle.
                kwargs["agnostic_nms"] = True
            else:
                kwargs["classes"] = [i for i, k in COCO_CLASS_MAP.items() if k in enabled]
            with loaded.lock:
                results = loaded.model(frame, **kwargs)
            for r in results:
                for box in r.boxes:
                    vehicle_class = loaded.class_for(int(box.cls[0].item()))
                    if vehicle_class not in enabled:
                        continue
                    conf = float(box.conf[0].item())
                    xyxy = box.xyxy[0].tolist()
                    # Normalize to 0-1
                    x1 = max(0.0, min(1.0, xyxy[0] / w))
                    y1 = max(0.0, min(1.0, xyxy[1] / h))
                    x2 = max(0.0, min(1.0, xyxy[2] / w))
                    y2 = max(0.0, min(1.0, xyxy[3] / h))
                    detections.append({"bbox": [x1, y1, x2, y2], "class": vehicle_class, "conf": conf})
            # The site-trained classifier normally decides the type once, at the moment a
            # vehicle is counted (camera_worker), on the same close-up crop it was trained
            # on. Running it on every frame also fed it far-away and half-visible
            # vehicles, and the per-frame votes could turn a car into a van.
            if settings.TYPE_REFINER_PER_FRAME:
                get_refiner().refine(frame, detections, enabled)
        except Exception as e:
            logger.error(f"Inference error: {e}")

        return detections
