<<<<<<< HEAD
# PMS AI — AI-Powered Parking Management System
**Document Owner & Author**: Immense Code — AJCL (Pvt.) Limited  
**Version**: 1.0.0 (Production Release)  
**System Architecture**: FastAPI (Python 3.11) + React 19 (Vite) + YOLOv8 + ByteTrack Tracker + SQLite / MySQL

---

## 🌟 Executive Overview
**PMS AI** is a centralized, AI-powered video analytics and parking intelligence platform that transforms standard CCTV cameras into configurable AI analytics sources. It provides reliable vehicle counting, visual real-time monitoring, directional classification, automated parking ticket reconciliation, and actionable traffic intelligence without code changes or model retraining.

---

## 🚀 Key Functional Features Implemented (Matching PRD v1.0)

### 1. User Roles & Access Control (RBAC) (PRD Section 2)
- **Roles Supported**:
  - `Super Admin`: Full system privileges, configuration, camera workers, and audit logs.
  - `Administrator`: Multi-site scope administration and camera management.
  - `Site Manager`: Site-level camera configuration, ticket review, and operational analytics.
  - `Monitoring Operator`: Live camera feed grid, recent event monitoring, and incident acknowledgment.
  - `Analyst`: Dashboards, traffic trends, class distributions, and CSV data exports.
  - `Auditor`: Read-only compliance review, event inspection, and immutable audit logs.
- **Interactive Role Switcher**: Quick dropdown in the header to switch active roles in real-time.

### 2. Multi-Site Management (PRD Section 3)
- Multi-site parking facilities (`Dolmen Mall Clifton`, `Emporium Mall Plaza North`, `Centaurus Mall Towers`).
- Site codes, addresses, coordinates, assigned managers, bay capacities, and live estimated occupancy.
- Site-filtered camera feeds and analytics.

### 3. Camera Management & Health SLA (PRD Section 4)
- Fixed CCTV RTSP streams, pre-recorded video files, and high-fidelity synthetic CCTV streams.
- Independent AI camera worker thread isolation (one failed stream never affects others).
- Health monitoring: Live inference FPS, latency (ms), reconnect attempts, and stream status (Online, Offline, Unstable).
- Controls: Stream Test, Start Worker, Stop Worker, Restart Worker, and AI Configuration Studio shortcut.

### 4. Visual AI Configuration Studio (The Core Differentiator) (PRD Section 5)
- **Interactive HTML5 Canvas**:
  - **ROI Polygons**: Draw entry, exit, lane, and queue zones by clicking vertices.
  - **Exclusion Zones**: Highlight areas to ignore (e.g. security kiosks or pedestrian sidewalks) shaded in red.
  - **Virtual Counting Lines**: Draw line gates with normal direction arrows indicating Forward orientation.
  - **Normalized Coordinates (0.0 to 1.0)**: Guarantees resolution independence across 1080p, 4K, and varied aspect ratios.
- **Configurable AI Parameters**:
  - Confidence threshold slider (25% - 90%)
  - Deduplication gate cooldown (1.0s - 10.0s) to eliminate duplicate counts from lingering vehicles.
  - Vehicle class filters: Car, Motorcycle, Delivery Van, Truck, Bus.
  - Movement directions: Forward, Backward, Left Turn, Right Turn.
- **Configuration Versioning & Rollback**:
  - Every published calibration is versioned (v1, v2...) with author, timestamp, and change log reason.
  - 1-click rollback restores prior calibrations instantly to running workers.

### 5. Live Multi-Camera Monitoring Screen (PRD Section 6)
- Multi-camera video grid (1x1 spotlight, 2x2, 3x3) with live MJPEG streams.
- AI bounding boxes, track IDs, vehicle classes, trajectory tails, and count flash effect.
- Live directional movement counters HUD (Forward, Backward, Left, Right).
- Saved layout presets: All Cameras, Entrance Cameras, Exit Cameras, Critical Ramps.
- Real-time movement events feed ticker and operational alert banners.

### 6. Parking Ticket Management & AI Reconciliation (PRD Section 7)
- Integrates with authoritative Parking Management System (PMS) transaction records.
- **Automated AI Reconciliation Engine**:
  - Associates camera vehicle crossings with PMS tickets using camera, time window, vehicle class, and license plate.
  - Discrepancy Detection:
    - `ticket_without_event`: Ticket recorded in PMS without verified AI camera vehicle crossing.
    - `event_without_ticket`: AI detected vehicle entering gate without PMS ticket (potential barrier bypass or tailgating!).
- Match confidence scores and manual discrepancy review.

### 7. Vehicle Movement Analytics & Reports (PRD Section 8)
- 24-hour traffic volume distribution chart with peak hour identification.
- Directional movement breakdown (Forward / Backward / Left / Right).
- Vehicle classification split (Cars, Vans, Motorcycles, Trucks, Buses).
- Camera SLA and uptime metrics table.
- 1-click CSV export of raw vehicle event datasets.

### 8. Vehicle Event History & Snapshot Evidence (PRD Section 9 & 11)
- Searchable chronological event history with camera, track ID, vehicle class, confidence, and review status.
- Event inspection modal with full snapshot image evidence and review annotation updates (`Reviewed`, `Incorrect Classification`, `Requires Investigation`).

### 9. Alerts & Notifications (PRD Section 10)
- Detects camera disconnects, worker FPS drops, frozen frames, and ticket discrepancies.
- Workflow: Acknowledge alert, resolve with detailed notes.

### 10. System Administration & Audit Logs (PRD Section 12)
- Immutable chronological log recording actor, role, action, resource target, outcome, IP address, and details payload.
- System settings for retention policies, disk quotas, and PMS integration endpoints.

---

## 💻 Tech Stack & Architecture

- **Backend**: Python 3.11, FastAPI 0.162, Uvicorn, SQLAlchemy 2.0, PyTorch, Ultralytics YOLOv8, ByteTrack / Centroid Tracking, OpenCV.
- **Frontend**: React 19, Vite 8, Lucide React, Chart.js, Tailwind CSS CDN + Modern Glassmorphic Vanilla CSS.
- **Database**: XAMPP MySQL/MariaDB by default (`pms_ai`); the former SQLite database is kept at `backend/pms_ai.db` as a backup after migration. Configure XAMPP credentials with `MYSQL_APP_HOST`, `MYSQL_APP_PORT`, `MYSQL_APP_USER`, and `MYSQL_APP_PASSWORD`, or override the full connection with `DATABASE_URL`.

---

## 🏃 Running the Application

### 1. Backend API & AI Workers
```bash
cd backend
python run_server.py
```
- Server runs on: `http://127.0.0.1:9000`
- Interactive Swagger API Docs: `http://127.0.0.1:9000/docs`
- WebSocket real-time events: `ws://127.0.0.1:8000/ws`

### 2. Frontend React Web App
```bash
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173
```
- Web Application URL: `http://127.0.0.1:5173/`

### 3. Demo Credentials
- **Super Admin**: `admin` / `admin123`
- **Site Manager**: `sitemanager` / `manager123`
- **Monitoring Operator**: `operator` / `operator123`
- **Traffic Analyst**: `analyst` / `analyst123`
- **Compliance Auditor**: `auditor` / `auditor123`
*(Note: You can also switch roles on the fly using the Role selector in the top navbar)*
=======
# PMS-AI-V2
PMS AI V2
>>>>>>> 3d4d2d94856e80befc597c47488bf5238fa9fa0b
