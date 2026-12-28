import cv2
import json
import logging
import os
import threading
import time
from datetime import datetime
from typing import Callable, Dict, List, Optional
import numpy as np

from ..config import CROPS_DIR, SNAPSHOTS_DIR, settings
from .type_refiner import get_refiner, pad_crop
from ..vehicle_classes import empty_counts, parse_enabled_classes
from .counting_rules import point_in_polygon
from .detector import VehicleDetector
from .synthetic_stream import SyntheticCCTVStream
from .tracker import VehicleTracker

logger = logging.getLogger("camera_worker")

# Frames wider than this are downscaled once on arrival. Detection works on
# normalized coordinates and YOLO letterboxes to 640px anyway, so a 1080p/4K
# source only adds cost to overlay rendering, JPEG encoding and snapshots.
MAX_PROCESS_WIDTH = 1280
PREVIEW_JPEG_QUALITY = 75
RAW_JPEG_QUALITY = 85
COUNT_FLASH_SECONDS = 0.6


# AI Studio colours for a negation gate, as BGR.
NEG_RED = (68, 68, 239)          # #ef4444 line / end handle
NEG_RED_SOFT = (113, 113, 248)   # #f87171 arrow, range outline
NEG_LABEL = (165, 165, 252)      # #fca5a5 name text
NEG_PILL = (29, 29, 127)         # rgba(127,29,29) direction pill
NAME_PILL = (42, 23, 15)         # rgba(15,23,42) name badge
START_GREEN = (129, 185, 16)     # #10b981 first end handle
WHITE = (255, 255, 255)


def _rounded_rect(img, x, y, w, h, r, fill, border=None):
    x, y, w, h = int(x), int(y), int(w), int(h)
    r = int(max(1, min(r, w / 2, h / 2)))
    cv2.rectangle(img, (x + r, y), (x + w - r, y + h), fill, -1)
    cv2.rectangle(img, (x, y + r), (x + w, y + h - r), fill, -1)
    for cx, cy in ((x + r, y + r), (x + w - r, y + r), (x + r, y + h - r), (x + w - r, y + h - r)):
        cv2.circle(img, (cx, cy), r, fill, -1, cv2.LINE_AA)
    if border is not None:
        for a, b in (((x + r, y), (x + w - r, y)), ((x + r, y + h), (x + w - r, y + h)),
                     ((x, y + r), (x, y + h - r)), ((x + w, y + r), (x + w, y + h - r))):
            cv2.line(img, a, b, border, 1, cv2.LINE_AA)
        for (cx, cy), start in (((x + r, y + r), 180), ((x + w - r, y + r), 270),
                                ((x + w - r, y + h - r), 0), ((x + r, y + h - r), 90)):
            cv2.ellipse(img, (cx, cy), (r, r), 0, start, start + 90, border, 1, cv2.LINE_AA)


def _dashed_line(img, p1, p2, color, thickness, dash, gap):
    length = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
    if length <= 0:
        return
    ux, uy = (p2[0] - p1[0]) / length, (p2[1] - p1[1]) / length
    pos = 0.0
    while pos < length:
        end = min(length, pos + dash)
        a = (int(round(p1[0] + ux * pos)), int(round(p1[1] + uy * pos)))
        b = (int(round(p1[0] + ux * end)), int(round(p1[1] + uy * end)))
        cv2.line(img, a, b, color, thickness, cv2.LINE_AA)
        pos = end + gap


def _studio_direction_label(line: Dict, direction) -> str:
    """Same wording as the AI Studio direction pill."""
    mode = str(line.get("direction_mode", "Forward")).strip().lower()
    if mode in {"both", "any"}:
        return "BOTH"
    angle = line.get("direction_angle")
    if angle not in (None, ""):
        try:
            return f"ANGLE {round(float(angle))} deg"
        except (TypeError, ValueError):
            pass
    dx, dy = direction
    if abs(dx) >= abs(dy):
        return "RIGHT" if dx > 0 else "LEFT"
    return "DOWN" if dy > 0 else "UP"


def _draw_negation_gate(frame, line, p1, p2, mid_x, mid_y, coverage_radius, directions, sectors, region=None):
    """Draw a negation gate as AI Studio shows it (Studio's canvas is 960 px wide)."""
    k = frame.shape[1] / 960.0

    def px(v):
        return max(1, int(round(v * k)))

    font = cv2.FONT_HERSHEY_SIMPLEX
    label_color = (229, 250, 209)  # #d1fae5

    # 180-degree range outline and its label (the red fill is blended in pass 1).
    for dir_x, dir_y, _arc, sector in sectors:
        cv2.polylines(frame, [sector], True, NEG_RED_SOFT, px(2), cv2.LINE_AA)
        lx = int(mid_x + dir_x * coverage_radius * 0.78)
        ly = int(mid_y + dir_y * coverage_radius * 0.78 + 4 * k)
        scale = 0.34 * k
        (tw, th), _ = cv2.getTextSize("180", font, scale, px(1))
        cv2.putText(frame, "180", (lx - tw // 2, ly), font, scale, label_color, px(1), cv2.LINE_AA)
        cv2.circle(frame, (lx + tw // 2 + px(3), ly - th), px(1.6), label_color, 1, cv2.LINE_AA)

    if region is not None:
        # Crossing region: dashed red outline (shaded in pass 1).
        pts = [tuple(int(v) for v in pt[0]) for pt in region]
        for a, b in zip(pts, pts[1:] + pts[:1]):
            _dashed_line(frame, a, b, NEG_RED, px(3), 12 * k, 6 * k)
    else:
        # Dashed red line.
        _dashed_line(frame, p1, p2, NEG_RED, px(4), 12 * k, 6 * k)

        # End handles: green start, red end, white ring.
        for point, color in ((p1, START_GREEN), (p2, NEG_RED)):
            cv2.circle(frame, point, px(11), color, -1, cv2.LINE_AA)
            cv2.circle(frame, point, px(11), WHITE, px(2.5), cv2.LINE_AA)

    # White centre dot with a red ring.
    cv2.circle(frame, (mid_x, mid_y), px(9), WHITE, -1, cv2.LINE_AA)
    cv2.circle(frame, (mid_x, mid_y), px(9), NEG_RED, px(2), cv2.LINE_AA)

    # Direction arrow(s) and the direction pill.
    if directions:
        arrow_len = 38 * k
        tip = min(0.9, 11.0 / 38.0)
        dx, dy = directions[0]
        arr = (int(mid_x + dx * arrow_len), int(mid_y + dy * arrow_len))
        cv2.arrowedLine(frame, (mid_x, mid_y), arr, NEG_RED_SOFT, px(3), cv2.LINE_AA, tipLength=tip)
        if len(directions) > 1:
            ox, oy = directions[1]
            opp = (int(mid_x + ox * arrow_len), int(mid_y + oy * arrow_len))
            cv2.arrowedLine(frame, (mid_x, mid_y), opp, NEG_RED_SOFT, px(3), cv2.LINE_AA, tipLength=tip)
        label = _studio_direction_label(line, (dx, dy))
        scale = 0.34 * k
        (tw, th), _ = cv2.getTextSize(label, font, scale, px(1))
        bx, by = arr[0] + 6 * k, arr[1] - 10 * k
        _rounded_rect(frame, bx, by, tw + 14 * k, 18 * k, 6 * k, NEG_PILL, NEG_RED_SOFT)
        cv2.putText(frame, label, (int(bx + 7 * k), int(by + 9 * k + th / 2)), font, scale, WHITE, px(1), cv2.LINE_AA)

    # Name badge: "-1  <name>" on a dark pill with a red border.
    name = f"-1  {line.get('name', 'Negation Gate')}"
    scale = 0.4 * k
    (tw, th), _ = cv2.getTextSize(name, font, scale, px(1))
    bx, by = p1[0] + 8 * k, p1[1] - 24 * k
    _rounded_rect(frame, bx, by, tw + 14 * k, 20 * k, 6 * k, NAME_PILL, NEG_RED)
    cv2.putText(frame, name, (int(bx + 7 * k), int(by + 10 * k + th / 2)), font, scale, NEG_LABEL, px(1), cv2.LINE_AA)


def _is_negation_gate(line: Dict) -> bool:
    return str(line.get("gate_type", "count")).strip().lower() == "negation"


def _gate_coverage_directions(line: Dict, width: int, height: int):
    """Return screen-pixel direction vectors for the gate's visible 180° ranges."""
    mode = str(line.get("direction_mode", "up")).strip().lower()
    angle_value = line.get("direction_angle")
    if mode == "custom" and angle_value is not None:
        try:
            angle = np.deg2rad(float(angle_value))
            dx, dy = float(np.cos(angle)) * width, float(np.sin(angle)) * height
            length = float(np.hypot(dx, dy)) or 1.0
            return [(dx / length, dy / length)]
        except (TypeError, ValueError):
            pass

    cardinal = {
        "up": (0.0, -1.0),
        "down": (0.0, 1.0),
        "left": (-1.0, 0.0),
        "right": (1.0, 0.0),
    }
    if mode in cardinal:
        return [cardinal[mode]]

    p1, p2 = line.get("p1", {}), line.get("p2", {})
    dx = (float(p2.get("x", 0)) - float(p1.get("x", 0))) * width
    dy = (float(p2.get("y", 0)) - float(p1.get("y", 0))) * height
    length = float(np.hypot(dx, dy))
    if not length:
        return [(0.0, -1.0)]
    normal = (-dy / length, dx / length)
    if mode in {"both", "any"}:
        return [normal, (-normal[0], -normal[1])]
    sign = -1.0 if mode == "backward" else 1.0
    return [(normal[0] * sign, normal[1] * sign)]

class CameraWorker:
    def __init__(self, camera_id: int, camera_code: str, camera_name: str, site_id: int,
                 source_type: str = "Synthetic CCTV", stream_url: str = "",
                 on_event_callback: Optional[Callable[[Dict], None]] = None,
                 on_health_callback: Optional[Callable[[Dict], None]] = None):
        self.camera_id = camera_id
        self.camera_code = camera_code
        self.camera_name = camera_name
        self.site_id = site_id
        self.source_type = source_type
        self.stream_url = stream_url
        self.on_event_callback = on_event_callback
        self.on_health_callback = on_health_callback

        self.running = False
        self.thread: Optional[threading.Thread] = None
        self.lock = threading.Lock()
        self.capture_lock = threading.Lock()
        self.latest_rtsp_frame: Optional[np.ndarray] = None
        self.capture_failed = False
        self.capture_thread: Optional[threading.Thread] = None

        # Analytics components
        self.detector = VehicleDetector()
        self.tracker = VehicleTracker(max_age=25, iou_threshold=0.3)
        self.synthetic_source = SyntheticCCTVStream(camera_code=camera_code, camera_name=camera_name)

        # Active configuration state
        self.config_version = 1
        self.regions: List[Dict] = []
        self.counting_lines: List[Dict] = []
        self.rules: List[Dict] = []
        self.enabled_directions: List[str] = ["Forward", "Backward", "Left", "Right"]

        # Latest frame buffers (for preview streaming). Annotated/raw JPEGs are
        # rendered lazily when a viewer asks for them and cached per frame, so a
        # camera nobody is watching spends no time drawing or encoding.
        self.latest_raw_frame: Optional[np.ndarray] = None
        self.latest_tracks: List[Dict] = []
        self.frame_seq = 0
        self._jpeg_cache: Dict[str, tuple] = {}
        self.render_lock = threading.Lock()

        # Health & Telemetry
        self.fps = 15.0
        self.last_frame_time: Optional[datetime] = None
        self.last_event_time: Optional[datetime] = None
        self.stream_status = "Online"
        self.ai_status = "Running"
        self.reconnect_attempts = 0
        self.total_counts = {"Forward": 0, "Backward": 0, "Left": 0, "Right": 0}
        self.vehicle_type_counts = empty_counts()
        self.flash_until = 0.0 # Show the "VEHICLE COUNTED" flash until this time
        self.flash_negated = False # True when the latest flash is a negation gate taking a count back

    def update_config(self, version: int, regions: List[Dict], counting_lines: List[Dict], 
                      rules: List[Dict], enabled_directions: List[str] = None,
                      enabled_classes=None, confidence_threshold: Optional[float] = None):
        with self.lock:
            self.config_version = version
            self.regions = regions
            self.counting_lines = counting_lines
            self.rules = rules
            if enabled_directions:
                self.enabled_directions = enabled_directions
            classes = parse_enabled_classes(enabled_classes)
            self.detector.configure(enabled_classes=classes, conf_thresh=confidence_threshold)
            logger.info(f"CameraWorker {self.camera_code} config updated to version {version} "
                        f"({len(counting_lines)} lines, {len(regions)} regions, classes: {','.join(classes)})")

    def start(self):
        if self.running:
            return
        self.running = True
        self.ai_status = "Running"
        self.thread = threading.Thread(target=self._worker_loop, daemon=True)
        self.thread.start()
        logger.info(f"CameraWorker {self.camera_code} started.")

    def stop(self):
        self.running = False
        self.ai_status = "Stopped"
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=2.0)
        if self.capture_thread and self.capture_thread.is_alive():
            self.capture_thread.join(timeout=1.0)
        logger.info(f"CameraWorker {self.camera_code} stopped.")

    def _notify_health(self):
        if self.on_health_callback:
            self.on_health_callback({
                "camera_id": self.camera_id,
                "fps": self.fps,
                "status": self.stream_status,
                "ai_status": self.ai_status,
                "reconnect_attempts": self.reconnect_attempts,
                "counts": self.total_counts,
                "vehicle_type_counts": dict(self.vehicle_type_counts),
            })

    def _read_rtsp_frames(self, cap):
        """Continuously drain RTSP input so inference always sees a recent frame."""
        while self.running:
            ret, frame = cap.read()
            if not ret:
                self.capture_failed = True
                self.stream_status = "Unstable"
                self._notify_health()
                return
            with self.capture_lock:
                self.latest_rtsp_frame = frame

    def _worker_loop(self):
        cap = None
        is_rtsp = self.source_type == "RTSP" and self.stream_url.startswith("rtsp://")
        
        frame_interval = 1.0 / settings.AI_MAX_FPS
        fps_calc_time = time.time()
        fps_frames = 0

        while self.running:
            loop_start = time.time()
            frame = None
            sim_dets = None

            try:
                if is_rtsp:
                    reader_running = self.capture_thread is not None and self.capture_thread.is_alive()
                    if cap is None or not cap.isOpened() or self.capture_failed or not reader_running:
                        if cap is not None:
                            cap.release()
                            cap = None
                        if self.capture_thread and self.capture_thread.is_alive():
                            self.capture_thread.join(timeout=0.2)
                        self.capture_thread = None
                        self.capture_failed = False
                        with self.capture_lock:
                            self.latest_rtsp_frame = None
                        self.reconnect_attempts += 1
                        # Force the RTSP-capable backend. Letting OpenCV auto-select
                        # backends falls through to CAP_IMAGES on failed RTSP opens,
                        # which emits misleading warnings containing the full URL.
                        cap = cv2.VideoCapture(self.stream_url, cv2.CAP_FFMPEG)
                        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                        if not cap.isOpened():
                            self.stream_status = "Offline"
                            self.ai_status = "Error"
                            self._notify_health()
                            logger.warning(
                                "RTSP stream open failed for camera %s (attempt %s); "
                                "check that the stream path and credentials are valid.",
                                self.camera_code,
                                self.reconnect_attempts
                            )
                            time.sleep(2.0)
                            continue
                        self.stream_status = "Online"
                        self.ai_status = "Running"
                        self.capture_thread = threading.Thread(
                            target=self._read_rtsp_frames, args=(cap,),
                            name=f"rtsp-reader-{self.camera_id}", daemon=True
                        )
                        self.capture_thread.start()

                    with self.capture_lock:
                        frame = self.latest_rtsp_frame
                        self.latest_rtsp_frame = None
                    if frame is None:
                        time.sleep(0.005)
                        continue
                else:
                    # Synthetic video stream
                    frame, sim_dets = self.synthetic_source.generate_frame()
                    self.stream_status = "Online"
                    self.ai_status = "Running"

                frame = self._limit_frame_size(frame)

                # Update timestamp
                now_dt = datetime.utcnow()
                self.last_frame_time = now_dt

                # 1. Detection
                detections = self.detector.detect(frame, synthetic_detections=sim_dets)

                # 2. Tracking & Counting
                with self.lock:
                    active_tracks, events = self.tracker.update(
                        detections=detections,
                        counting_lines=self.counting_lines,
                        regions=self.regions,
                        rules=self.rules
                    )
                type_counts = empty_counts()
                for track in active_tracks:
                    vehicle_type = str(track.get("class", "")).lower()
                    if vehicle_type in type_counts:
                        type_counts[vehicle_type] += 1
                self.vehicle_type_counts = type_counts

                # 3. Handle any counting events
                if events:
                    self.flash_until = time.time() + COUNT_FLASH_SECONDS
                    self.flash_negated = events[-1].get("count_effect") == "negate"
                    for ev in events:
                        dir_name = ev["direction"]
                        is_negation = ev.get("count_effect") == "negate"
                        if not is_negation and dir_name in self.total_counts:
                            self.total_counts[dir_name] += 1
                        self.last_event_time = now_dt

                        # Build event payload
                        event_code = f"EVT-{now_dt.strftime('%Y%m%d')}-{random_event_suffix()}"
                        crop = self._event_crop(frame, active_tracks, ev["tracking_id"])
                        if not is_negation:
                            self._decide_type_at_count(ev, crop, active_tracks, event_code)
                        snapshot_url = self._save_event_snapshot(frame, active_tracks, event_code)
                        self._save_event_crop(crop, event_code)
                        event_payload = {
                            "event_code": event_code,
                            "site_id": self.site_id,
                            "camera_id": self.camera_id,
                            "camera_code": self.camera_code,
                            "camera_name": self.camera_name,
                            "config_version": self.config_version,
                            "tracking_id": ev["tracking_id"],
                            "vehicle_class": ev["vehicle_class"],
                            "license_plate": ev.get("license_plate"),
                            "direction": ev["direction"],
                            "line_id": ev.get("line_id"),
                            "rule_id": ev.get("rule_id"),
                            "rule_direction": ev.get("rule_direction"),
                            "rule_action": ev.get("rule_action"),
                            "line_name": ev.get("line_name"),
                            "count_effect": ev.get("count_effect", "count"),
                            "was_counted": ev.get("was_counted", False),
                            "counted_tracking_id": ev.get("counted_tracking_id"),
                            "confidence": ev["confidence"],
                            "snapshot_url": snapshot_url,
                            "timestamp": now_dt.isoformat()
                        }

                        if self.on_event_callback:
                            try:
                                self.on_event_callback(event_payload)
                            except Exception as ex:
                                logger.error(f"Error in on_event_callback: {ex}")

                # 4. Publish the frame; overlays + JPEG are produced on demand.
                with self.lock:
                    self.latest_raw_frame = frame
                    self.latest_tracks = active_tracks
                    self.frame_seq += 1

                # FPS Calculation
                fps_frames += 1
                if time.time() - fps_calc_time >= 1.0:
                    self.fps = round(fps_frames / (time.time() - fps_calc_time), 1)
                    fps_frames = 0
                    fps_calc_time = time.time()
                    if self.on_health_callback:
                        self.on_health_callback({
                            "camera_id": self.camera_id,
                            "fps": self.fps,
                            "status": self.stream_status,
                            "ai_status": self.ai_status,
                            "reconnect_attempts": self.reconnect_attempts,
                            "counts": self.total_counts,
                            "vehicle_type_counts": dict(self.vehicle_type_counts)
                        })

            except Exception as e:
                logger.error(f"Exception in CameraWorker {self.camera_code}: {e}", exc_info=True)
                self.ai_status = "Error"
                time.sleep(1.0)

            # Frame rate throttle
            elapsed = time.time() - loop_start
            sleep_time = max(0.005, frame_interval - elapsed)
            time.sleep(sleep_time)

        if cap is not None:
            cap.release()

    def _save_event_snapshot(self, frame: np.ndarray, active_tracks: List[Dict], event_code: str) -> Optional[str]:
        """Persist an annotated frame as evidence for a ticket-generating crossing."""
        try:
            SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)
            filename = f"{event_code}.jpg"
            filepath = os.path.join(str(SNAPSHOTS_DIR), filename)
            snapshot = self._render_overlays(frame.copy(), active_tracks)
            if not cv2.imwrite(filepath, snapshot, [cv2.IMWRITE_JPEG_QUALITY, 92]):
                logger.warning("Could not write event snapshot %s", filepath)
                return None
            return f"/snapshots/{filename}"
        except Exception:
            logger.exception("Could not save crossing snapshot for %s", event_code)
            return None

    @staticmethod
    def _event_crop(frame: np.ndarray, active_tracks: List[Dict], tracking_id) -> Optional[np.ndarray]:
        """The counted vehicle without overlays. Track boxes are normalized (0-1); the
        crop is padded exactly like the type refiner's input."""
        try:
            track = next((t for t in active_tracks if t.get("id") == tracking_id), None)
            if not track or not track.get("bbox"):
                return None
            h, w = frame.shape[:2]
            x1, y1, x2, y2 = (float(v) for v in track["bbox"])
            return pad_crop(frame, (x1 * w, y1 * h, x2 * w, y2 * h))
        except Exception:
            logger.exception("Could not crop counted vehicle %s", tracking_id)
            return None

    def _decide_type_at_count(self, ev: Dict, crop: Optional[np.ndarray], active_tracks: List[Dict],
                              event_code: str) -> None:
        """Let the type refiner decide the counted vehicle's type once, on the same crop
        that is saved for training, instead of trusting per-frame votes that include
        far-away and half-visible frames. Keeps the detector's type when the refiner
        has no model, does not cover that type, or is not confident."""
        current = str(ev.get("vehicle_class") or "").lower()
        decided = get_refiner().classify_crop(crop, current, set(self.detector.enabled_classes))
        if not decided:
            return
        new_class, conf = decided
        if new_class != current:
            logger.info("[%s] %s type %s -> %s (refiner %.0f%%)", self.camera_code, event_code,
                        current, new_class, conf * 100)
            ev["vehicle_class"] = new_class
            # The evidence snapshot shows the decided type on the counted vehicle.
            for t in active_tracks:
                if t.get("id") == ev.get("tracking_id"):
                    t["class"] = new_class

    @staticmethod
    def _save_event_crop(crop: Optional[np.ndarray], event_code: str) -> None:
        """Save the counted vehicle's crop for labelling and training."""
        if crop is None:
            return
        try:
            CROPS_DIR.mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(CROPS_DIR / f"{event_code}.jpg"), crop, [cv2.IMWRITE_JPEG_QUALITY, 95])
        except Exception:
            logger.exception("Could not save vehicle crop for %s", event_code)

    @staticmethod
    def _limit_frame_size(frame: np.ndarray) -> np.ndarray:
        h, w = frame.shape[:2]
        if w <= MAX_PROCESS_WIDTH:
            return frame
        scale = MAX_PROCESS_WIDTH / float(w)
        return cv2.resize(frame, (MAX_PROCESS_WIDTH, int(round(h * scale))), interpolation=cv2.INTER_AREA)

    def _render_overlays(self, frame: np.ndarray, active_tracks: List[Dict]) -> np.ndarray:
        """Draw zones, gates, tracks and the HUD onto ``frame`` (modified in place)."""
        h, w = frame.shape[:2]
        with self.lock:
            regions = list(self.regions)
            counting_lines = list(self.counting_lines)
            counts = dict(self.total_counts)

        # Pass 1: every translucent fill goes onto ONE overlay that is blended
        # once. Copying + blending the full frame per zone/gate was the single
        # most expensive part of rendering.
        region_pts = []
        for reg in regions:
            points = reg.get("points", [])
            if len(points) >= 3:
                pts = np.array([[int(p["x"] * w), int(p["y"] * h)] for p in points], np.int32).reshape((-1, 1, 2))
                region_pts.append((reg, pts))

        gate_geometry = []
        gate_regions = {}  # id(line) -> pixel polygon of a crossing-region gate
        for line in counting_lines:
            p1 = (int(line["p1"]["x"] * w), int(line["p1"]["y"] * h))
            p2 = (int(line["p2"]["x"] * w), int(line["p2"]["y"] * h))
            mid_x = int((p1[0] + p2[0]) / 2)
            mid_y = int((p1[1] + p2[1]) / 2)
            gate_length = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
            coverage_radius = int(min(w * 64 / 960, max(w * 24 / 960, gate_length * 0.14)))
            directions = _gate_coverage_directions(line, w, h)
            sectors = []
            for dir_x, dir_y in directions:
                direction_angle = float(np.arctan2(dir_y, dir_x))
                arc_angles = np.linspace(direction_angle - np.pi / 2, direction_angle + np.pi / 2, 49)
                arc_points = [
                    (int(mid_x + np.cos(a) * coverage_radius), int(mid_y + np.sin(a) * coverage_radius))
                    for a in arc_angles
                ]
                sector = np.array([(mid_x, mid_y), *arc_points], dtype=np.int32).reshape((-1, 1, 2))
                sectors.append((dir_x, dir_y, arc_points, sector))
            gate_geometry.append((line, p1, p2, mid_x, mid_y, coverage_radius, directions, sectors))
            if isinstance(line.get("points"), list) and len(line["points"]) >= 3:
                gate_regions[id(line)] = np.array(
                    [(int(pt["x"] * w), int(pt["y"] * h)) for pt in line["points"]], dtype=np.int32
                ).reshape((-1, 1, 2))

        if region_pts or gate_geometry:
            overlay = frame.copy()
            for reg, pts in region_pts:
                color = (0, 0, 160) if reg.get("type") == "exclusion" else (180, 100, 20)
                cv2.fillPoly(overlay, [pts], color)
            for line, *_, sectors in gate_geometry:
                if id(line) in gate_regions:
                    region_fill = NEG_RED if _is_negation_gate(line) else (0, 200, 255)
                    cv2.fillPoly(overlay, [gate_regions[id(line)]], region_fill)
                sector_fill = NEG_RED if _is_negation_gate(line) else (65, 185, 120)
                for _dx, _dy, _arc, sector in sectors:
                    cv2.fillPoly(overlay, [sector], sector_fill)
            cv2.addWeighted(overlay, 0.22, frame, 0.78, 0, frame)

        # Pass 2: outlines, labels and handles (opaque, cheap).
        if time.time() < self.flash_until:
            flash_color = (60, 60, 240) if self.flash_negated else (0, 255, 0)
            flash_text = "COUNT REVERSED (-1)" if self.flash_negated else "VEHICLE COUNTED"
            cv2.rectangle(frame, (2, 2), (w - 3, h - 3), flash_color, 4)
            cv2.putText(frame, flash_text, (int(w / 2) - 80, 40),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, flash_color, 2, cv2.LINE_AA)

        for reg, pts in region_pts:
            label_pos = (pts[0][0][0], max(20, pts[0][0][1] - 8))
            if reg.get("type") == "exclusion":
                cv2.polylines(frame, [pts], True, (0, 0, 240), 2, cv2.LINE_AA)
                cv2.putText(frame, f"[EXCLUSION: {reg.get('name', '')}]", label_pos,
                            cv2.FONT_HERSHEY_SIMPLEX, 0.40, (0, 0, 240), 1, cv2.LINE_AA)
            else:
                cv2.polylines(frame, [pts], True, (255, 180, 50), 2, cv2.LINE_AA)
                cv2.putText(frame, reg.get("name", "ROI"), label_pos,
                            cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 200, 80), 1, cv2.LINE_AA)

        handle_radius = max(6, int(w * 8 / 960))
        direction_radius = max(7, int(w * 9 / 960))
        for line, p1, p2, mid_x, mid_y, coverage_radius, directions, sectors in gate_geometry:
            if _is_negation_gate(line):
                # Same look as in AI Studio, so operators recognise it.
                _draw_negation_gate(frame, line, p1, p2, mid_x, mid_y, coverage_radius, directions, sectors,
                                    gate_regions.get(id(line)))
                continue
            for dir_x, dir_y, arc_points, sector in sectors:
                cv2.polylines(frame, [sector], True, (100, 230, 170), 2, cv2.LINE_AA)
                cv2.circle(frame, arc_points[0], handle_radius, (90, 115, 245), -1, cv2.LINE_AA)
                cv2.circle(frame, arc_points[-1], handle_radius, (90, 115, 245), -1, cv2.LINE_AA)
                cv2.circle(
                    frame,
                    (int(mid_x + dir_x * coverage_radius), int(mid_y + dir_y * coverage_radius)),
                    direction_radius, (220, 100, 230), -1, cv2.LINE_AA,
                )
                cv2.putText(
                    frame, "180 deg",
                    (int(mid_x + dir_x * coverage_radius * 0.68), int(mid_y + dir_y * coverage_radius * 0.68)),
                    cv2.FONT_HERSHEY_SIMPLEX, max(0.4, w / 2400), (230, 255, 240),
                    max(1, int(w / 960)), cv2.LINE_AA,
                )

            if id(line) in gate_regions:
                # Crossing region: yellow outline (shaded in pass 1).
                cv2.polylines(frame, [gate_regions[id(line)]], True, (0, 230, 255), 2, cv2.LINE_AA)
            else:
                # Bright yellow counting line
                cv2.line(frame, p1, p2, (0, 230, 255), 3, cv2.LINE_AA)
                cv2.circle(frame, p1, 5, (0, 200, 255), -1)
                cv2.circle(frame, p2, 5, (0, 200, 255), -1)

            # Draw the selected movement direction arrow.
            if directions:
                arrow_x, arrow_y = directions[0]
                arr_end = (int(mid_x + arrow_x * 45), int(mid_y + arrow_y * 45))
                cv2.arrowedLine(frame, (mid_x, mid_y), arr_end, (0, 255, 120), 2, tipLength=0.35)
                line_mode = str(line.get("direction_mode", "Forward"))
                if line_mode.lower() == "custom" and line.get("direction_angle") is not None:
                    arrow_label = f"ANGLE {int(float(line['direction_angle']))} deg"
                else:
                    arrow_label = line_mode.upper()
                cv2.putText(frame, arrow_label, (arr_end[0] + 5, arr_end[1]),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 255, 120), 1, cv2.LINE_AA)
                if len(directions) > 1:
                    opposite = directions[1]
                    opposite_end = (int(mid_x + opposite[0] * 45), int(mid_y + opposite[1] * 45))
                    cv2.arrowedLine(frame, (mid_x, mid_y), opposite_end, (0, 255, 120), 2, tipLength=0.35)

            # Line label
            cv2.putText(frame, line.get("name", "Counting Gate"), (p1[0], max(20, p1[1] - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 240, 255), 1, cv2.LINE_AA)

        # Draw Active Tracks (Bounding Boxes, Trajectories, Labels)
        for trk in active_tracks:
            bbox = trk["bbox"]
            bx1 = int(bbox[0] * w)
            by1 = int(bbox[1] * h)
            bx2 = int(bbox[2] * w)
            by2 = int(bbox[3] * h)

            color = (0, 255, 200) # Mint green
            cv2.rectangle(frame, (bx1, by1), (bx2, by2), color, 2)

            # Trajectory history tail
            traj = trk.get("trajectory", [])
            if len(traj) > 1:
                for idx in range(len(traj) - 1):
                    t1 = (int(traj[idx][0] * w), int(traj[idx][1] * h))
                    t2 = (int(traj[idx + 1][0] * w), int(traj[idx + 1][1] * h))
                    alpha_color = (0, int(150 + idx * 10), 255)
                    cv2.line(frame, t1, t2, alpha_color, 2, cv2.LINE_AA)

            # Label banner
            lbl = f"ID #{trk['id']} {trk['class'].upper()} {int(trk['confidence']*100)}%"
            (tw, th), _ = cv2.getTextSize(lbl, cv2.FONT_HERSHEY_SIMPLEX, 0.40, 1)
            cv2.rectangle(frame, (bx1, max(0, by1 - th - 6)), (bx1 + tw + 6, by1), (20, 25, 30), -1)
            cv2.rectangle(frame, (bx1, max(0, by1 - th - 6)), (bx1 + tw + 6, by1), color, 1)
            cv2.putText(frame, lbl, (bx1 + 3, by1 - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (255, 255, 255), 1, cv2.LINE_AA)

        # Live Direction Counter OSD HUD in bottom left
        hud_y = h - 22
        cv2.rectangle(frame, (10, h - 36), (360, h - 8), (15, 20, 25), -1)
        cv2.rectangle(frame, (10, h - 36), (360, h - 8), (60, 70, 80), 1)
        hud_text = f"FWD: {counts['Forward']} | BWD: {counts['Backward']} | LEFT: {counts['Left']} | RIGHT: {counts['Right']}"
        cv2.putText(frame, hud_text, (18, hud_y), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (0, 255, 220), 1, cv2.LINE_AA)

        return frame

    def get_latest_frame_jpeg(self, raw: bool = False, stream: bool = False) -> Optional[bytes]:
        """JPEG of the newest frame (annotated unless ``raw``), encoded at most once per frame.

        ``stream`` makes the smaller live-feed version (STREAM_MAX_WIDTH / STREAM_JPEG_QUALITY).
        """
        key = ("raw" if raw else "annotated") + ("-stream" if stream else "")
        with self.lock:
            seq = self.frame_seq
            frame = self.latest_raw_frame
            tracks = self.latest_tracks
            cached = self._jpeg_cache.get(key)
        if frame is None:
            return None
        if cached and cached[0] == seq:
            return cached[1]
        # Serialize renders so concurrent viewers of the same frame share one encode.
        with self.render_lock:
            cached = self._jpeg_cache.get(key)
            if cached and cached[0] == seq:
                return cached[1]
            if raw:
                image, quality = frame, RAW_JPEG_QUALITY
            else:
                image, quality = self._render_overlays(frame.copy(), tracks), PREVIEW_JPEG_QUALITY
            if stream:
                quality = min(quality, settings.STREAM_JPEG_QUALITY)
                height, width = image.shape[:2]
                if width > settings.STREAM_MAX_WIDTH:
                    scale = settings.STREAM_MAX_WIDTH / width
                    image = cv2.resize(image, (settings.STREAM_MAX_WIDTH, max(1, int(height * scale))),
                                       interpolation=cv2.INTER_AREA)
            ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
            if not ok:
                return None
            data = jpeg.tobytes()
            self._jpeg_cache[key] = (seq, data)
            return data

def random_event_suffix() -> str:
    import uuid, time
    return f"{int(time.time()*1000)%1000000:06d}-{uuid.uuid4().hex[:4].upper()}"
