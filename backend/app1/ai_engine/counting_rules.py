import math
import time
from typing import List, Dict, Tuple, Optional

def point_in_polygon(x: float, y: float, polygon: List[Dict[str, float]]) -> bool:
    """Ray casting algorithm to determine if normalized point (x, y) is inside polygon."""
    n = len(polygon)
    if n < 3:
        return False
    inside = False
    p1x = polygon[0]["x"]
    p1y = polygon[0]["y"]
    for i in range(n + 1):
        p2x = polygon[i % n]["x"]
        p2y = polygon[i % n]["y"]
        if y > min(p1y, p2y):
            if y <= max(p1y, p2y):
                if x <= max(p1x, p2x):
                    if p1y != p2y:
                        xinters = (y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                    if p1x == p2x or x <= xinters:
                        inside = not inside
        p1x, p1y = p2x, p2y
    return inside

def ccw(A: Tuple[float, float], B: Tuple[float, float], C: Tuple[float, float]) -> bool:
    """Counter-clockwise test for 3 points."""
    return (C[1] - A[1]) * (B[0] - A[0]) > (B[1] - A[1]) * (C[0] - A[0])

def line_segments_intersect(A: Tuple[float, float], B: Tuple[float, float], 
                            C: Tuple[float, float], D: Tuple[float, float]) -> bool:
    """Check if line segment AB intersects CD."""
    return (ccw(A, C, D) != ccw(B, C, D)) and (ccw(A, B, C) != ccw(A, B, D))

def segment_crosses_polygon(a: Tuple[float, float], b: Tuple[float, float],
                            polygon: List[Dict[str, float]]) -> bool:
    """True if segment ab cuts through the polygon (used when a vehicle jumps over a
    crossing region between two frames, both ends outside it)."""
    n = len(polygon)
    hits = 0
    for i in range(n):
        c = (polygon[i]["x"], polygon[i]["y"])
        d = (polygon[(i + 1) % n]["x"], polygon[(i + 1) % n]["y"])
        if line_segments_intersect(a, b, c, d):
            hits += 1
            if hits >= 2:
                return True
    return False


def classify_movement_direction(p_prev: Tuple[float, float], p_curr: Tuple[float, float],
                                line_p1: Tuple[float, float], line_p2: Tuple[float, float]) -> str:
    """
    Classify movement as Forward, Backward, Left, or Right relative to the line orientation.
    line_p1 -> line_p2 forms the gate line.
    The normal points to the 'Forward' side.
    """
    # Line vector
    lx = line_p2[0] - line_p1[0]
    ly = line_p2[1] - line_p1[1]
    
    # Motion vector
    mx = p_curr[0] - p_prev[0]
    my = p_curr[1] - p_prev[1]
    
    # Normal to the line (rotated 90 degrees counter-clockwise)
    nx = -ly
    ny = lx
    n_len = math.hypot(nx, ny)
    if n_len > 0:
        nx /= n_len
        ny /= n_len

    # Tangent along the line
    tx = lx
    ty = ly
    t_len = math.hypot(tx, ty)
    if t_len > 0:
        tx /= t_len
        ty /= t_len
        
    dot_normal = mx * nx + my * ny
    dot_tangent = mx * tx + my * ty

    # Determine dominant axis of movement
    if abs(dot_normal) >= abs(dot_tangent):
        return "Forward" if dot_normal > 0 else "Backward"
    else:
        return "Right" if dot_tangent > 0 else "Left"

def classify_gate_crossing_direction(p_prev: Tuple[float, float], p_curr: Tuple[float, float],
                                     line_p1: Tuple[float, float], line_p2: Tuple[float, float]) -> Optional[str]:
    """Return the side-to-side direction of a gate crossing, independent of approach angle."""
    lx = line_p2[0] - line_p1[0]
    ly = line_p2[1] - line_p1[1]
    mx = p_curr[0] - p_prev[0]
    my = p_curr[1] - p_prev[1]
    normal_motion = mx * -ly + my * lx
    if abs(normal_motion) < 1e-10:
        return None
    return "Forward" if normal_motion > 0 else "Backward"

class DeduplicationManager:
    """Manages cooldowns to avoid duplicate counts for a vehicle hovering over a counting line."""
    def __init__(self, cooldown_seconds: float = 3.0):
        self.cooldown_seconds = cooldown_seconds
        self.last_counted_time: Dict[int, float] = {} # track_id -> timestamp

    def can_count(self, track_id: int) -> bool:
        now = time.time()
        last_time = self.last_counted_time.get(track_id, 0.0)
        if now - last_time >= self.cooldown_seconds:
            self.last_counted_time[track_id] = now
            # Clean up old tracks
            if len(self.last_counted_time) > 200:
                self.last_counted_time = {k: v for k, v in self.last_counted_time.items() if now - v < 60.0}
            return True
        return False
