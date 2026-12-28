import json
import logging
import threading
from typing import Dict, List, Optional, Callable
from .camera_worker import CameraWorker

logger = logging.getLogger("worker_manager")

class WorkerManager:
    _instance = None

    def __new__(cls, *args, **kwargs):
        if not cls._instance:
            cls._instance = super(WorkerManager, cls).__new__(cls)
            cls._instance.workers: Dict[int, CameraWorker] = {}
            cls._instance.event_listeners: List[Callable[[Dict], None]] = []
            cls._instance.health_listeners: List[Callable[[Dict], None]] = []
            cls._instance.lock = threading.RLock()
            cls._instance.starting = set()
        return cls._instance

    def register_event_listener(self, listener: Callable[[Dict], None]):
        if listener not in self.event_listeners:
            self.event_listeners.append(listener)

    def register_health_listener(self, listener: Callable[[Dict], None]):
        if listener not in self.health_listeners:
            self.health_listeners.append(listener)

    def _broadcast_event(self, event_data: Dict):
        for listener in self.event_listeners:
            try:
                listener(event_data)
            except Exception as e:
                logger.error(f"Error notifying event listener: {e}")

    def _broadcast_health(self, health_data: Dict):
        for listener in self.health_listeners:
            try:
                listener(health_data)
            except Exception as e:
                logger.error(f"Error notifying health listener: {e}")

    def start_camera(self, camera_id: int, camera_code: str, camera_name: str, site_id: int,
                     source_type: str = "Synthetic CCTV", stream_url: str = "") -> Optional[CameraWorker]:
        with self.lock:
            if camera_id in self.workers:
                worker = self.workers[camera_id]
                if not worker.running:
                    worker.start()
                return worker
            if camera_id in self.starting:
                return None
            self.starting.add(camera_id)

        try:
            worker = CameraWorker(
                camera_id=camera_id,
                camera_code=camera_code,
                camera_name=camera_name,
                site_id=site_id,
                source_type=source_type,
                stream_url=stream_url,
                on_event_callback=self._broadcast_event,
                on_health_callback=self._broadcast_health
            )
            with self.lock:
                self.workers[camera_id] = worker
                self.starting.discard(camera_id)
                worker.start()
            return worker
        except Exception:
            with self.lock:
                self.starting.discard(camera_id)
            raise

    def stop_camera(self, camera_id: int):
        with self.lock:
            worker = self.workers.get(camera_id)
        if worker:
            worker.stop()

    def remove_camera(self, camera_id: int):
        with self.lock:
            worker = self.workers.pop(camera_id, None)
        if worker:
            worker.stop()

    def restart_camera(self, camera_id: int):
        with self.lock:
            worker = self.workers.get(camera_id)
        if worker:
            worker.stop()
            worker.start()

    def get_worker(self, camera_id: int) -> Optional[CameraWorker]:
        with self.lock:
            return self.workers.get(camera_id)

    def update_camera_config(self, camera_id: int, version: int, regions: List[Dict],
                             counting_lines: List[Dict], rules: List[Dict],
                             enabled_directions: List[str] = None,
                             enabled_classes=None, confidence_threshold: Optional[float] = None):
        worker = self.get_worker(camera_id)
        if worker:
            worker.update_config(
                version=version,
                regions=regions,
                counting_lines=counting_lines,
                rules=rules,
                enabled_directions=enabled_directions,
                enabled_classes=enabled_classes,
                confidence_threshold=confidence_threshold,
            )

    def get_all_health(self) -> Dict[int, Dict]:
        health_map = {}
        with self.lock:
            workers = list(self.workers.items())
        for cam_id, w in workers:
            health_map[cam_id] = {
                "camera_id": cam_id, "camera_code": w.camera_code, "fps": w.fps,
                "stream_status": w.stream_status, "ai_status": w.ai_status,
                "reconnect_attempts": w.reconnect_attempts,
                "last_frame": w.last_frame_time.isoformat() if w.last_frame_time else None,
                "last_event": w.last_event_time.isoformat() if w.last_event_time else None,
                "counts": dict(w.total_counts),
                "vehicle_type_counts": dict(w.vehicle_type_counts)
            }
        return health_map

    def stop_all(self):
        with self.lock:
            workers = list(self.workers.values())
        for w in workers:
            w.stop()
        with self.lock:
            self.workers.clear()

worker_manager = WorkerManager()
