import math
import time
from typing import List, Dict, Tuple, Optional
from .counting_rules import (
    line_segments_intersect,
    classify_movement_direction,
    classify_gate_crossing_direction,
    point_in_polygon,
    segment_crosses_polygon,
)

# Crossing regions: a vehicle counts as soon as it is inside the region (anywhere)
# and has moved at least this far (normalized frame units, 0.03 = 3% of the frame)
# in the gate's direction since it was first seen there. The minimum keeps parked
# or waiting vehicles from being counted on detection-box jitter.
REGION_MIN_TRAVEL = 0.03

_CARDINAL_VECTORS = {"up": (0.0, -1.0), "down": (0.0, 1.0), "left": (-1.0, 0.0), "right": (1.0, 0.0)}


def _region_points(line: Dict) -> Optional[List[Dict[str, float]]]:
    points = line.get("points")
    return points if isinstance(points, list) and len(points) >= 3 else None


def _region_headings(line: Dict) -> List[Tuple[Tuple[float, float], str]]:
    """The movement directions a region gate counts, each with its direction label.

    The gate's p1 -> p2 axis gives the same Forward/Backward/Left/Right meaning as a
    line gate, so rules and reports read the same.
    """
    mode = str(line.get("direction_mode") or "").strip().lower()
    p1 = (line["p1"]["x"], line["p1"]["y"])
    p2 = (line["p2"]["x"], line["p2"]["y"])
    lx, ly = p2[0] - p1[0], p2[1] - p1[1]
    length = math.hypot(lx, ly)
    forward = (-ly / length, lx / length) if length else (0.0, -1.0)
    backward = (-forward[0], -forward[1])

    if mode == "custom" and line.get("direction_angle") not in (None, ""):
        try:
            angle = math.radians(float(line["direction_angle"]))
            heading = (math.cos(angle), math.sin(angle))
            return [(heading, _direction_for_vector(heading, p1, p2))]
        except (TypeError, ValueError):
            pass
    if mode in _CARDINAL_VECTORS:
        heading = _CARDINAL_VECTORS[mode]
        return [(heading, _direction_for_vector(heading, p1, p2))]
    if mode == "forward":
        return [(forward, "Forward")]
    if mode == "backward":
        return [(backward, "Backward")]
    both = [(forward, "Forward"), (backward, "Backward")]
    if mode in {"both", "any"}:
        return both
    enabled = {str(d).lower() for d in line.get("enabled_directions") or []}
    if not enabled or enabled & {"both", "any"}:
        return both
    return [(vec, label) for vec, label in both
            if enabled & ({"forward", "up"} if label == "Forward" else {"backward", "down"})]


def _region_motion_direction(line: Dict, start: Tuple[float, float],
                             now: Tuple[float, float]) -> Tuple[Optional[str], float]:
    """(direction label, progress) for movement start -> now inside a region gate.

    The label is set once the vehicle has moved REGION_MIN_TRAVEL within the
    180-degree range of a counted direction. progress is the furthest it has moved
    along any counted direction (negative when it is moving away from all of them).
    """
    move = (now[0] - start[0], now[1] - start[1])
    progress = -math.inf
    for heading, label in _region_headings(line):
        along = move[0] * heading[0] + move[1] * heading[1]
        if along >= REGION_MIN_TRAVEL:
            return label, along
        progress = max(progress, along)
    return None, progress

# A vehicle that was counted, then lost (occlusion, missed detections) and
# re-acquired under a new track ID near where it vanished, keeps its "counted"
# status so it is not counted again at the next gate.
REACQUIRE_SECONDS = 2.5
REACQUIRE_DISTANCE = 0.10  # normalized frame units


def _direction_for_screen_mode(mode: str, p1: Tuple[float, float], p2: Tuple[float, float]) -> Optional[str]:
    """Map a screen arrow (Up/Down/Left/Right) to the line-relative direction."""
    vectors = {
        "up": (0.0, -1.0),
        "down": (0.0, 1.0),
        "left": (-1.0, 0.0),
        "right": (1.0, 0.0),
    }
    vector = vectors.get(str(mode or "").strip().lower())
    if not vector:
        return None

    lx, ly = p2[0] - p1[0], p2[1] - p1[1]
    line_length = math.hypot(lx, ly)
    if line_length == 0:
        return None
    tx, ty = lx / line_length, ly / line_length
    nx, ny = -ty, tx
    move_x, move_y = vector
    dot_normal = move_x * nx + move_y * ny
    dot_tangent = move_x * tx + move_y * ty
    if abs(dot_normal) >= abs(dot_tangent):
        return "Forward" if dot_normal > 0 else "Backward"
    return "Right" if dot_tangent > 0 else "Left"


def _screen_direction_vector(mode: str) -> Optional[Tuple[float, float]]:
    """Return the screen-space heading vector for a cardinal gate selection."""
    return {
        "up": (0.0, -1.0),
        "down": (0.0, 1.0),
        "left": (-1.0, 0.0),
        "right": (1.0, 0.0),
    }.get(str(mode or "").strip().lower())


def _direction_for_vector(
    direction: Tuple[float, float],
    p1: Tuple[float, float],
    p2: Tuple[float, float],
) -> Optional[str]:
    """Map an arbitrary screen heading to the gate's Forward/Backward/Left/Right label."""
    lx, ly = p2[0] - p1[0], p2[1] - p1[1]
    line_length = math.hypot(lx, ly)
    if line_length == 0:
        return None
    tx, ty = lx / line_length, ly / line_length
    nx, ny = -ty, tx
    dot_normal = direction[0] * nx + direction[1] * ny
    dot_tangent = direction[0] * tx + direction[1] * ty
    if abs(dot_normal) >= abs(dot_tangent):
        return "Forward" if dot_normal >= 0 else "Backward"
    return "Right" if dot_tangent >= 0 else "Left"


def _moves_within_selected_half_plane(
    p_prev: Tuple[float, float],
    p_curr: Tuple[float, float],
    direction: Tuple[float, float],
) -> bool:
    """Accept headings in the selected 180-degree range (within +/- 90 degrees)."""
    dx = p_curr[0] - p_prev[0]
    dy = p_curr[1] - p_prev[1]
    return dx * direction[0] + dy * direction[1] > 1e-10

class Track:
    def __init__(self, track_id: int, bbox: List[float], vehicle_class: str, confidence: float):
        self.track_id = track_id
        self.bbox = bbox # [x1, y1, x2, y2] normalized 0-1
        self.vehicle_class = vehicle_class
        self.confidence = confidence
        # Confidence-weighted class votes. The detector can flip between close
        # classes (car/suv, van/bus) from frame to frame; the track keeps the
        # class it was seen as most, so its event gets a stable vehicle type.
        self.class_votes: Dict[str, float] = {vehicle_class: confidence}
        self.history: List[Tuple[float, float, float]] = [] # [(cx, cy, timestamp)]
        self.age = 0
        self.time_since_update = 0
        self.plate: str = ""  # License plate from synthetic / ANPR
        self.update_centroid(bbox)

    def vote_class(self, vehicle_class: str, confidence: float):
        self.class_votes[vehicle_class] = self.class_votes.get(vehicle_class, 0.0) + confidence
        self.vehicle_class = max(self.class_votes, key=self.class_votes.get)

    def get_centroid(self) -> Tuple[float, float]:
        x1, y1, x2, y2 = self.bbox
        return ((x1 + x2) / 2.0, (y1 + y2) / 2.0)

    def update_centroid(self, bbox: List[float]):
        self.bbox = bbox
        cx, cy = self.get_centroid()
        now = time.time()
        self.history.append((cx, cy, now))
        if len(self.history) > 30:
            self.history.pop(0)

class VehicleTracker:
    def __init__(self, max_age: int = 25, iou_threshold: float = 0.3):
        self.max_age = max_age
        self.iou_threshold = iou_threshold
        self.next_id = 1
        self.tracks: Dict[int, Track] = {}
        # One count per vehicle per camera, however many gates it crosses.
        self.counted_track_ids: set = set()
        # Track ID -> tracking ID the vehicle was originally counted under. A
        # re-acquired vehicle keeps it, so a negation gate cancels the right count.
        self.count_origin: Dict[int, int] = {}
        # Tracks that crossed a negation gate and have not been counted since,
        # so one reversal never takes away more than one count.
        self.negated_track_ids: set = set()
        # (x, y, lost_at, origin_tracking_id) of counted vehicles whose tracks were recently lost.
        self.recently_counted: List[Tuple[float, float, float, int]] = []
        # (track_id, gate_id) -> where a vehicle's movement in a crossing region is measured
        # from: just before it entered, where it was first seen inside, or where it turned.
        self.region_entry: Dict[Tuple[int, str], Tuple[float, float]] = {}

    def _region_step(self, track_id: int, track: "Track", gate_id: str, points: List[Dict[str, float]],
                     p_prev: Tuple[float, float], p_curr: Tuple[float, float]
                     ) -> Optional[Tuple[Tuple[float, float], Tuple[float, float]]]:
        """Follow a track in a crossing region. Returns (start, now) while it is in the
        region, on the step it leaves, or when it jumps right over it; else None."""
        key = (track_id, gate_id)
        was_in = point_in_polygon(p_prev[0], p_prev[1], points)
        now_in = point_in_polygon(p_curr[0], p_curr[1], points)
        if now_in:
            # Entering: measure from just outside. First seen inside: from there.
            return self.region_entry.setdefault(key, p_prev), p_curr
        if was_in:
            # The step that leaves the region still counts toward its movement in it.
            return self.region_entry.pop(key, p_prev), p_curr
        if segment_crosses_polygon(p_prev, p_curr, points):
            return p_prev, p_curr
        return None

    @staticmethod
    def _is_negation_gate(line: Dict) -> bool:
        return str(line.get("gate_type", "count")).strip().lower() == "negation"

    def _inherit_counted_status(self, track: "Track") -> Optional[int]:
        """True if a new track is most likely a counted vehicle re-acquired.

        Only vehicles that are currently lost qualify: recently pruned tracks,
        or counted tracks that were not matched this frame. A vehicle that is
        still being tracked never passes its status on, so a tailgating car
        right behind a counted one is still counted.

        Returns the tracking ID the vehicle was originally counted under, or
        None if the new track is a different vehicle.
        """
        cx, cy = track.get_centroid()
        candidates = [(x, y, ("lost", i, origin)) for i, (x, y, _t, origin) in enumerate(self.recently_counted)]
        for tid in self.counted_track_ids:
            other = self.tracks.get(tid)
            if other is not None and other.time_since_update > 0:
                ox, oy = other.get_centroid()
                candidates.append((ox, oy, ("stale", tid, self.count_origin.get(tid, tid))))
        best = None
        for x, y, ref in candidates:
            dist = math.hypot(cx - x, cy - y)
            if dist <= REACQUIRE_DISTANCE and (best is None or dist < best[0]):
                best = (dist, ref)
        if best is None:
            return None
        kind, key, origin = best[1]
        if kind == "lost":
            self.recently_counted.pop(key)  # each lost vehicle is re-acquired once
        return origin

    def compute_iou(self, boxA: List[float], boxB: List[float]) -> float:
        xA = max(boxA[0], boxB[0])
        yA = max(boxA[1], boxB[1])
        xB = min(boxA[2], boxB[2])
        yB = min(boxA[3], boxB[3])

        interArea = max(0.0, xB - xA) * max(0.0, yB - yA)
        boxAArea = (boxA[2] - boxA[0]) * (boxA[3] - boxA[1])
        boxBArea = (boxB[2] - boxB[0]) * (boxB[3] - boxB[1])

        iou = interArea / float(boxAArea + boxBArea - interArea + 1e-6)
        return iou

    def update(self, detections: List[Dict], counting_lines: List[Dict], 
               regions: List[Dict], rules: List[Dict]) -> Tuple[List[Dict], List[Dict]]:
        """
        detections: list of {'bbox': [x1, y1, x2, y2], 'class': str, 'conf': float}
        Returns:
            active_tracks_data: list of tracks for drawing overlays
            events_generated: list of counting events triggered in this frame
        """
        for t in self.tracks.values():
            t.time_since_update += 1
            t.age += 1

        matched_tracks = set()
        matched_dets = set()

        # Match existing tracks with detections based on IoU + distance
        for track_id, track in self.tracks.items():
            best_iou = 0.0
            best_det_idx = -1
            tcx, tcy = track.get_centroid()

            for i, det in enumerate(detections):
                if i in matched_dets:
                    continue
                iou = self.compute_iou(track.bbox, det["bbox"])
                dcx = (det["bbox"][0] + det["bbox"][2]) / 2.0
                dcy = (det["bbox"][1] + det["bbox"][3]) / 2.0
                dist = math.hypot(tcx - dcx, tcy - dcy)
                
                # Check match criteria
                if iou > self.iou_threshold or (dist < 0.08 and det["class"] == track.vehicle_class):
                    if iou > best_iou:
                        best_iou = iou
                        best_det_idx = i
            
            if best_det_idx >= 0:
                det = detections[best_det_idx]
                track.update_centroid(det["bbox"])
                track.vote_class(det["class"], det["conf"])
                track.confidence = det["conf"]
                track.time_since_update = 0
                # Persist plate info if provided by detector/synthetic stream
                if det.get("plate"):
                    track.plate = det["plate"]
                matched_tracks.add(track_id)
                matched_dets.add(best_det_idx)

        # Create new tracks for unmatched detections
        for i, det in enumerate(detections):
            if i not in matched_dets:
                new_track = Track(self.next_id, det["bbox"], det["class"], det["conf"])
                new_track.plate = det.get("plate") or ""
                origin = self._inherit_counted_status(new_track)
                if origin is not None:
                    self.counted_track_ids.add(self.next_id)
                    self.count_origin[self.next_id] = origin
                self.tracks[self.next_id] = new_track
                self.next_id += 1

        # Prune old tracks (remember where counted vehicles were lost)
        now = time.time()
        dead_ids = [tid for tid, t in self.tracks.items() if t.time_since_update > self.max_age]
        for tid in dead_ids:
            if tid in self.counted_track_ids:
                cx, cy = self.tracks[tid].get_centroid()
                self.recently_counted.append((cx, cy, now, self.count_origin.get(tid, tid)))
                self.counted_track_ids.discard(tid)
            self.count_origin.pop(tid, None)
            self.negated_track_ids.discard(tid)
            del self.tracks[tid]
        if dead_ids:
            dead = set(dead_ids)
            self.region_entry = {k: v for k, v in self.region_entry.items() if k[0] not in dead}
        self.recently_counted = [entry for entry in self.recently_counted if now - entry[2] <= REACQUIRE_SECONDS]

        # Check line crossing events & counting rules
        events_generated = []
        for track_id, track in self.tracks.items():
            if len(track.history) < 2:
                continue
            is_counted = track_id in self.counted_track_ids
            # Counted and not counted again since its last negation: nothing to do.
            if not is_counted and track_id in self.negated_track_ids and all(
                self._is_negation_gate(l) for l in counting_lines
            ):
                continue

            p_curr = track.history[-1][:2]
            p_prev = track.history[-2][:2]

            # Check if current point is in exclusion region
            is_excluded = False
            for reg in regions:
                if reg.get("type") == "exclusion" and reg.get("points"):
                    if point_in_polygon(p_curr[0], p_curr[1], reg["points"]):
                        is_excluded = True
                        break
            if is_excluded:
                continue

            # Check counting gates: crossing regions (polygon) and legacy lines
            for line in counting_lines:
                region = _region_points(line)
                crossing = None
                if region is not None and track.time_since_update == 0:
                    # Region state is followed every frame, before the skips below,
                    # so entry points are known even for gates that are skipped now.
                    crossing = self._region_step(track_id, track, str(line.get("id")), region, p_prev, p_curr)
                is_negation = self._is_negation_gate(line)
                if is_negation:
                    # A negation gate takes back at most one count per crossing
                    # vehicle until that vehicle is counted again.
                    if not is_counted and track_id in self.negated_track_ids:
                        continue
                elif is_counted:
                    # Already counted at a gate: further gates don't count it again.
                    continue
                p1 = (line["p1"]["x"], line["p1"]["y"])
                p2 = (line["p2"]["x"], line["p2"]["y"])
                
                line_mode = str(line.get("direction_mode", "")).strip().lower()
                if region is not None:
                    if crossing is None:
                        continue
                    direction, progress = _region_motion_direction(line, crossing[0], crossing[1])
                    if direction is None:
                        key = (track_id, str(line.get("id")))
                        if progress < 0 and key in self.region_entry:
                            # Moving the other way: measure afresh from here, so a
                            # vehicle that turns back toward the gate direction is
                            # judged on its new movement.
                            self.region_entry[key] = p_curr
                        continue
                    is_enabled = True
                    matches = {
                        "forward": ["forward", "up"],
                        "backward": ["backward", "down"],
                    }.get(direction.lower(), [direction.lower()])
                elif line_segments_intersect(p_prev, p_curr, p1, p2):
                    line_mode = str(line.get("direction_mode", "")).strip().lower()
                    is_bidirectional = line_mode in {"both", "any"}
                    screen_direction = _screen_direction_vector(line_mode)
                    custom_direction = None
                    if line_mode == "custom" and line.get("direction_angle") is not None:
                        try:
                            angle = math.radians(float(line["direction_angle"]))
                            custom_direction = (math.cos(angle), math.sin(angle))
                        except (TypeError, ValueError):
                            custom_direction = None
                    expected_direction = (
                        _direction_for_vector(custom_direction, p1, p2)
                        if custom_direction
                        else _direction_for_screen_mode(line_mode, p1, p2)
                    )

                    if is_bidirectional or line_mode in {"forward", "backward"}:
                        # A gate crossing already constrains the vehicle to one of
                        # the two 180-degree half-planes around the gate normal.
                        direction = classify_gate_crossing_direction(p_prev, p_curr, p1, p2)
                    elif custom_direction and expected_direction:
                        direction = expected_direction
                    elif screen_direction and expected_direction:
                        # Cardinal selections accept diagonal approaches across the
                        # selected 180-degree heading range, not only the old narrow
                        # dominant-axis wedge.
                        direction = expected_direction
                    else:
                        direction = classify_movement_direction(p_prev, p_curr, p1, p2)
                    if direction is None:
                        continue
                    
                    # Check if direction is enabled for this line (supports Up, Down, Left, Right, Forward, Backward, Both)
                    enabled_dirs = [str(d).lower() for d in line.get("enabled_directions", ["Forward", "Backward", "Left", "Right"])]
                    dir_lower = direction.lower()
                    dir_aliases = {
                        "forward": ["forward", "up"],
                        "backward": ["backward", "down"],
                        "left": ["left"],
                        "right": ["right"]
                    }
                    matches = dir_aliases.get(dir_lower, [dir_lower])
                    if is_bidirectional:
                        # Count side-to-side gate crossings in either direction. Motion along
                        # the gate does not count as a directional crossing.
                        is_enabled = direction in {"Forward", "Backward"}
                    elif line_mode in {"forward", "backward"}:
                        is_enabled = direction.lower() == line_mode
                    elif custom_direction and expected_direction:
                        is_enabled = (
                            direction == expected_direction
                            and _moves_within_selected_half_plane(p_prev, p_curr, custom_direction)
                        )
                    elif screen_direction and expected_direction:
                        is_enabled = (
                            direction == expected_direction
                            and _moves_within_selected_half_plane(p_prev, p_curr, screen_direction)
                        )
                    elif expected_direction:
                        is_enabled = direction == expected_direction
                    else:
                        is_enabled = any(alias in enabled_dirs for alias in matches) or "both" in enabled_dirs or "any" in enabled_dirs or len(enabled_dirs) == 0

                else:
                    continue

                if is_enabled:
                    # Find matching rule
                    matching_rule = None
                    for r in rules:
                        if r.get("line_id") == line.get("id"):
                            r_dir = str(r.get("direction", "")).lower()
                            mode_aliases = {
                                "up": {"forward", "up"},
                                "down": {"backward", "down"},
                                "left": {"left"},
                                "right": {"right"},
                            }.get(line_mode, set())
                            if (
                                line_mode == "custom"
                                or r_dir in matches
                                or r_dir in mode_aliases
                                or r_dir in ["both", "any", ""]
                                or not r_dir
                            ):
                                matching_rule = r
                                break

                    events_generated.append({
                        "tracking_id": track_id,
                        "vehicle_class": track.vehicle_class,
                        "license_plate": track.plate or None,
                        "direction": direction,
                        "confidence": round(track.confidence, 2),
                        "line_id": line.get("id"),
                        "line_name": line.get("name", "Counting Line"),
                        "rule_id": matching_rule.get("id") if matching_rule else "R-AUTO",
                        "rule_direction": matching_rule.get("direction") if matching_rule else None,
                        "rule_action": matching_rule.get("action") if matching_rule else None,
                        "position": p_curr,
                        "count_effect": "negate" if is_negation else "count",
                        # For a negation: whether this vehicle's own count is
                        # known on this camera, and the ID it was counted under.
                        "was_counted": is_counted,
                        "counted_tracking_id": self.count_origin.get(track_id, track_id) if is_counted else None,
                    })
                    if is_negation:
                        # Un-count it: if it turns round and comes back in, it counts again.
                        self.counted_track_ids.discard(track_id)
                        self.count_origin.pop(track_id, None)
                        self.negated_track_ids.add(track_id)
                    else:
                        # Count each vehicle once, even if it crosses several
                        # gates (or two gates in the same frame).
                        self.counted_track_ids.add(track_id)
                        self.count_origin[track_id] = track_id
                        self.negated_track_ids.discard(track_id)
                    break

        # Format track summaries for rendering
        active_tracks_data = []
        for tid, t in self.tracks.items():
            if t.time_since_update <= 2:
                active_tracks_data.append({
                    "id": tid,
                    "bbox": t.bbox,
                    "class": t.vehicle_class,
                    "confidence": round(t.confidence, 2),
                    "trajectory": [pt[:2] for pt in t.history[-10:]]
                })

        return active_tracks_data, events_generated
