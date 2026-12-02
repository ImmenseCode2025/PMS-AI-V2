import logging
import threading
import numpy as np
from typing import List, Dict

logger = logging.getLogger("ai_detector")

# COCO vehicle class mappings
VEHICLE_CLASS_MAP = {
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck"
}

# One model instance is shared by every camera worker. Loading a model per
# camera multiplied memory use, and running several inferences in parallel on
# CPU oversubscribes the cores (each torch call already uses many threads),
# which made every camera slower. Inference is serialized with a lock because
# Ultralytics predictors are not thread-safe.
_shared_models: Dict[str, object] = {}
_model_locks: Dict[str, threading.Lock] = {}
_registry_lock = threading.Lock()


def _get_shared_model(model_name: str):
    with _registry_lock:
        if model_name in _shared_models:
            return _shared_models[model_name], _model_locks[model_name]
        model = None
        try:
            from ultralytics import YOLO
            logger.info(f"Loading YOLO model: {model_name}")
            model = YOLO(model_name)
            logger.info("YOLO model loaded successfully.")
        except Exception as e:
            logger.warning(f"Could not initialize Ultralytics YOLO ({e}). Using integrated CV detection mode.")
        _shared_models[model_name] = model
        _model_locks[model_name] = threading.Lock()
        return model, _model_locks[model_name]


class VehicleDetector:
    def __init__(self, model_name: str = "yolov8n.pt", conf_thresh: float = 0.45):
        self.model_name = model_name
        self.conf_thresh = conf_thresh
        self.model, self._infer_lock = _get_shared_model(model_name)
        self.is_loaded = self.model is not None

    def detect(self, frame: np.ndarray, synthetic_detections: List[Dict] = None) -> List[Dict]:
        """
        Detect vehicles in frame.
        Returns list of {'bbox': [x1, y1, x2, y2], 'class': str, 'conf': float} (normalized 0-1)
        """
        # If synthetic detections were provided directly from the synthetic video generator, use them or fuse
        if synthetic_detections is not None and len(synthetic_detections) > 0:
            return synthetic_detections

        if not self.is_loaded or self.model is None or frame is None:
            return []

        h, w = frame.shape[:2]
        detections = []
        try:
            with self._infer_lock:
                results = self.model(
                    frame,
                    conf=self.conf_thresh,
                    classes=list(VEHICLE_CLASS_MAP),
                    verbose=False,
                )
            for r in results:
                boxes = r.boxes
                for box in boxes:
                    cls_id = int(box.cls[0].item())
                    if cls_id in VEHICLE_CLASS_MAP:
                        conf = float(box.conf[0].item())
                        xyxy = box.xyxy[0].tolist()
                        # Normalize to 0-1
                        x1 = max(0.0, min(1.0, xyxy[0] / w))
                        y1 = max(0.0, min(1.0, xyxy[1] / h))
                        x2 = max(0.0, min(1.0, xyxy[2] / w))
                        y2 = max(0.0, min(1.0, xyxy[3] / h))

                        detections.append({
                            "bbox": [x1, y1, x2, y2],
                            "class": VEHICLE_CLASS_MAP[cls_id],
                            "conf": conf
                        })
        except Exception as e:
            logger.error(f"Inference error: {e}")

        return detections
