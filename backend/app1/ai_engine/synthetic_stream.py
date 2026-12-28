import cv2
import numpy as np
import time
import random
from datetime import datetime
from typing import Tuple, List, Dict

class SyntheticVehicle:
    def __init__(self, v_id: int, v_class: str, color: Tuple[int, int, int], 
                 start_x: float, start_y: float, vx: float, vy: float, plate: str):
        self.v_id = v_id
        self.v_class = v_class
        self.color = color # BGR
        self.x = start_x # 0-1
        self.y = start_y # 0-1
        self.vx = vx
        self.vy = vy
        self.plate = plate
        self.width = 0.09 if v_class in ["bus", "truck"] else (0.04 if v_class in ["motorcycle", "bicycle"] else (0.055 if v_class == "rickshaw" else 0.07))
        self.height = 0.14 if v_class in ["bus", "truck"] else (0.06 if v_class in ["motorcycle", "bicycle"] else (0.08 if v_class == "rickshaw" else 0.10))
        self.is_active = True

    def update(self):
        self.x += self.vx
        self.y += self.vy
        # Out of screen bounds check
        if self.y < -0.2 or self.y > 1.2 or self.x < -0.2 or self.x > 1.2:
            self.is_active = False

    def get_bbox(self) -> List[float]:
        x1 = max(0.0, self.x - self.width / 2)
        y1 = max(0.0, self.y - self.height / 2)
        x2 = min(1.0, self.x + self.width / 2)
        y2 = min(1.0, self.y + self.height / 2)
        return [x1, y1, x2, y2]

class SyntheticCCTVStream:
    """
    Generates realistic parking lot CCTV frames with vehicles moving through gates and aisles.
    """
    def __init__(self, camera_code: str = "CAM-01", camera_name: str = "North Gate Entry",
                 width: int = 640, height: int = 360):
        self.camera_code = camera_code
        self.camera_name = camera_name
        self.width = width
        self.height = height
        self.vehicles: List[SyntheticVehicle] = []
        self.next_vehicle_id = 1
        self.last_spawn_time = time.time()
        self.frame_count = 0
        
        # Vehicle types and colors
        self.classes = ["car", "car", "car", "suv", "van", "motorcycle", "rickshaw", "truck"]
        self.colors = [
            (210, 210, 210), # Silver
            (30, 30, 30),    # Black
            (180, 50, 40),   # Deep Blue
            (40, 50, 200),   # Red
            (240, 240, 240), # White
            (50, 150, 50)    # Greenish
        ]
        self.plate_prefixes = ["ABC", "KHI", "LHR", "ISB", "AJC", "PMS"]

    def _spawn_vehicle(self):
        v_class = random.choice(self.classes)
        color = random.choice(self.colors)
        plate = f"{random.choice(self.plate_prefixes)}-{random.randint(100, 999)}"
        
        # Determine trajectory: Entering (South -> North) or Exiting (North -> South) or Turning
        route_type = random.choice(["enter", "exit", "turn_right", "turn_left"])
        
        if route_type == "enter":
            # Entering: moving upward from bottom lane
            vx = random.uniform(-0.0005, 0.0005)
            vy = random.uniform(-0.006, -0.009)
            v = SyntheticVehicle(self.next_vehicle_id, v_class, color, 
                                 start_x=random.uniform(0.38, 0.44), start_y=1.05, 
                                 vx=vx, vy=vy, plate=plate)
        elif route_type == "exit":
            # Exiting: moving downward from top lane
            vx = random.uniform(-0.0005, 0.0005)
            vy = random.uniform(0.006, 0.009)
            v = SyntheticVehicle(self.next_vehicle_id, v_class, color, 
                                 start_x=random.uniform(0.56, 0.62), start_y=-0.05, 
                                 vx=vx, vy=vy, plate=plate)
        elif route_type == "turn_right":
            # Entering then turning right into parking aisle
            vx = random.uniform(0.005, 0.008)
            vy = random.uniform(-0.002, 0.002)
            v = SyntheticVehicle(self.next_vehicle_id, v_class, color, 
                                 start_x=-0.05, start_y=random.uniform(0.45, 0.55), 
                                 vx=vx, vy=vy, plate=plate)
        else: # turn_left
            vx = random.uniform(-0.008, -0.005)
            vy = random.uniform(-0.002, 0.002)
            v = SyntheticVehicle(self.next_vehicle_id, v_class, color, 
                                 start_x=1.05, start_y=random.uniform(0.45, 0.55), 
                                 vx=vx, vy=vy, plate=plate)

        self.vehicles.append(v)
        self.next_vehicle_id += 1

    def generate_frame(self) -> Tuple[np.ndarray, List[Dict]]:
        self.frame_count += 1
        now = time.time()
        
        # Periodic vehicle spawning
        if now - self.last_spawn_time > random.uniform(2.5, 4.5):
            if len(self.vehicles) < 5:
                self._spawn_vehicle()
                self.last_spawn_time = now

        # Create canvas: dark asphalt road
        frame = np.full((self.height, self.width, 3), 42, dtype=np.uint8)

        # Parking lot pavement markings
        # Sidewalk / curbs (gray borders)
        cv2.rectangle(frame, (0, 0), (int(self.width * 0.22), self.height), (70, 75, 75), -1)
        cv2.rectangle(frame, (int(self.width * 0.78), 0), (self.width, self.height), (70, 75, 75), -1)
        
        # Curb edges (yellow)
        cv2.line(frame, (int(self.width * 0.22), 0), (int(self.width * 0.22), self.height), (0, 190, 230), 2)
        cv2.line(frame, (int(self.width * 0.78), 0), (int(self.width * 0.78), self.height), (0, 190, 230), 2)

        # Center dashed yellow divider line
        lane_x = int(self.width * 0.50)
        for y in range(0, self.height, 40):
            cv2.line(frame, (lane_x, y), (lane_x, y + 20), (0, 215, 255), 2)

        # Gate booth / security kiosk
        cv2.rectangle(frame, (int(self.width * 0.48), int(self.height * 0.46)), 
                             (int(self.width * 0.52), int(self.height * 0.54)), (110, 110, 120), -1)
        cv2.rectangle(frame, (int(self.width * 0.48), int(self.height * 0.46)), 
                             (int(self.width * 0.52), int(self.height * 0.54)), (200, 200, 210), 1)

        # Parking bays on left and right sides
        for i in range(5):
            py = int(self.height * (0.12 + i * 0.18))
            # Left bays
            cv2.line(frame, (10, py), (int(self.width * 0.20), py), (220, 220, 220), 1)
            # Right bays
            cv2.line(frame, (int(self.width * 0.80), py), (self.width - 10, py), (220, 220, 220), 1)

        # Draw parked cars in bays (static)
        cv2.rectangle(frame, (15, int(self.height * 0.14)), (int(self.width * 0.18), int(self.height * 0.26)), (130, 60, 50), -1)
        cv2.rectangle(frame, (15, int(self.height * 0.50)), (int(self.width * 0.18), int(self.height * 0.62)), (180, 180, 180), -1)
        cv2.rectangle(frame, (int(self.width * 0.82), int(self.height * 0.32)), (self.width - 15, int(self.height * 0.44)), (40, 120, 160), -1)

        # Update and draw moving vehicles
        detections = []
        active_vehicles = []
        for v in self.vehicles:
            v.update()
            if v.is_active:
                active_vehicles.append(v)
                bbox = v.get_bbox()
                x1 = int(bbox[0] * self.width)
                y1 = int(bbox[1] * self.height)
                x2 = int(bbox[2] * self.width)
                y2 = int(bbox[3] * self.height)

                # Vehicle body
                cv2.rectangle(frame, (x1, y1), (x2, y2), v.color, -1)
                cv2.rectangle(frame, (x1, y1), (x2, y2), (255, 255, 255), 1)
                
                # Windshield / roof detail
                wm_x1 = int(x1 + (x2 - x1) * 0.2)
                wm_y1 = int(y1 + (y2 - y1) * 0.25)
                wm_x2 = int(x2 - (x2 - x1) * 0.2)
                wm_y2 = int(y2 - (y2 - y1) * 0.35)
                cv2.rectangle(frame, (wm_x1, wm_y1), (wm_x2, wm_y2), (50, 60, 70), -1)

                # Headlights / taillights
                if v.vy < 0: # moving up
                    cv2.circle(frame, (x1 + 4, y1 + 3), 2, (0, 255, 255), -1)
                    cv2.circle(frame, (x2 - 4, y1 + 3), 2, (0, 255, 255), -1)
                else: # moving down
                    cv2.circle(frame, (x1 + 4, y2 - 3), 2, (0, 0, 255), -1)
                    cv2.circle(frame, (x2 - 4, y2 - 3), 2, (0, 0, 255), -1)

                # Record detection
                detections.append({
                    "bbox": bbox,
                    "class": v.v_class,
                    "conf": round(random.uniform(0.88, 0.98), 2),
                    "plate": v.plate
                })

        self.vehicles = active_vehicles

        # CCTV On Screen Display (OSD)
        # Top-left camera info
        osd_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cv2.putText(frame, f"CAM: {self.camera_code} [{self.camera_name}]", (16, 26), 
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 0), 1, cv2.LINE_AA)
        cv2.putText(frame, f"LIVE REC | {osd_time} | 15.0 FPS", (16, 44), 
                    cv2.FONT_HERSHEY_SIMPLEX, 0.40, (220, 220, 220), 1, cv2.LINE_AA)
        
        # Red live blinking circle
        if (int(now * 2) % 2) == 0:
            cv2.circle(frame, (self.width - 24, 22), 6, (0, 0, 255), -1)
        cv2.putText(frame, "LIVE", (self.width - 64, 26), 
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)

        return frame, detections
