import json
from datetime import datetime, timedelta
import random
from sqlalchemy.orm import Session
from .models import User, Site, Camera, AIConfiguration, VehicleEvent, ParkingTicket
from .services.auth_service import hash_password
from .vehicle_classes import DEFAULT_ENABLED_CLASSES, DEFAULT_ENABLED_CLASSES_CSV

def seed_database(db: Session):
    # Check if database already seeded
    if db.query(User).count() > 0:
        return

    print("Seeding PMS AI database with initial demo data...")

    # 1. Users (Roles from PRD Section 2)
    users = [
        User(
            username="admin",
            email="superadmin@pms-ai.com",
            hashed_password=hash_password("admin123"),
            full_name="Hamza Tariq (Super Admin)",
            role="Super Admin",
            is_active=True,
            assigned_site_ids="[30, 31, 35]"
        ),
        User(
            username="sitemanager",
            email="manager@pms-ai.com",
            hashed_password=hash_password("manager123"),
            full_name="Bilal Sheikh (Site Manager)",
            role="Site Manager",
            is_active=True,
            assigned_site_ids="[30, 31]"
        ),
        User(
            username="operator",
            email="operator@pms-ai.com",
            hashed_password=hash_password("operator123"),
            full_name="Zubair Ahmed (Monitoring Operator)",
            role="Monitoring Operator",
            is_active=True,
            assigned_site_ids="[30]"
        ),
        User(
            username="analyst",
            email="analyst@pms-ai.com",
            hashed_password=hash_password("analyst123"),
            full_name="Ayesha Khan (Traffic Analyst)",
            role="Analyst",
            is_active=True,
            assigned_site_ids="[30, 31, 35]"
        ),
        User(
            username="auditor",
            email="auditor@pms-ai.com",
            hashed_password=hash_password("auditor123"),
            full_name="Saeed Qureshi (Compliance Auditor)",
            role="Auditor",
            is_active=True,
            assigned_site_ids="[30, 31, 35]"
        )
    ]
    for u in users:
        db.add(u)
    db.commit()

    # 2. Sites (Synchronized from MySQL pms.parking_site)
    sites = [
        Site(
            id=30,
            code="KMCPS16",
            name="Hyper Star Beach View",
            address="Habib Bank Limited, Clifton",
            city="Karachi",
            latitude=24.8023734,
            longitude=67.0300371,
            site_manager_id=2,
            site_manager_name="Bilal Sheikh",
            time_zone="Asia/Karachi",
            operating_hours="24/7 (Mon - Sun)",
            status="Active",
            total_capacity=500,
            notes="Authoritative PMS parking site (SGI: KMCPS16) with collection point."
        ),
        Site(
            id=31,
            code="KMCPS17",
            name="Clifton Center",
            address="Leopards couriers boat basin, Clifton",
            city="Karachi",
            latitude=24.8271845,
            longitude=67.0338927,
            site_manager_id=2,
            site_manager_name="Bilal Sheikh",
            time_zone="Asia/Karachi",
            operating_hours="08:00 - 02:00",
            status="Active",
            total_capacity=500,
            notes="Authoritative PMS parking site (SGI: KMCPS17)."
        ),
        Site(
            id=35,
            code="KMCPS3",
            name="Sasi Arcade",
            address="Raj Rasoi, Clifton",
            city="Karachi",
            latitude=24.8297782,
            longitude=67.0338493,
            site_manager_id=1,
            site_manager_name="Hamza Tariq",
            time_zone="Asia/Karachi",
            operating_hours="24/7 (Mon - Sun)",
            status="Active",
            total_capacity=340,
            notes="Authoritative PMS parking site (SGI: KMCPS3)."
        )
    ]
    for s in sites:
        db.add(s)
    db.commit()

    # 3. Cameras (PRD Section 4)
    cameras = [
        Camera(
            id=1,
            code="CAM-KHI-ENT01",
            name="North Gate Entrance Main Lane",
            site_id=30,
            location="North Gate Entry",
            camera_type="Fixed CCTV",
            source_type="Synthetic CCTV",
            stream_url="mock://stream/cam-1",
            stream_status="Online",
            ai_processing="Running",
            config_status="Configured",
            fps=15.0,
            resolution="1920x1080",
            expected_fps=25,
            orientation="Overhead 45deg Facing Inward",
            manufacturer="Hikvision AcuSense",
            model="DS-2CD2T87G2-L",
            enabled_directions="Forward,Backward,Left,Right"
        ),
        Camera(
            id=2,
            code="CAM-KHI-EXT01",
            name="South Gate Exit Barrier",
            site_id=30,
            location="South Gate Exit",
            camera_type="Fixed CCTV",
            source_type="Synthetic CCTV",
            stream_url="mock://stream/cam-2",
            stream_status="Online",
            ai_processing="Running",
            config_status="Configured",
            fps=15.0,
            resolution="1920x1080",
            expected_fps=25,
            orientation="Overhead 35deg Outward",
            manufacturer="Dahua WizMind",
            model="IPC-HFW5442T-ASE",
            enabled_directions="Forward,Backward"
        ),
        Camera(
            id=3,
            code="CAM-KHI-RMP01",
            name="Basement Level 1 Inbound Ramp",
            site_id=30,
            location="Basement Ramp A",
            camera_type="Fixed CCTV",
            source_type="Synthetic CCTV",
            stream_url="mock://stream/cam-3",
            stream_status="Online",
            ai_processing="Running",
            config_status="Configured",
            fps=14.8,
            resolution="1920x1080",
            expected_fps=25,
            orientation="Angle Downward Ramp",
            manufacturer="Axis Communications",
            model="P1455-LE",
            enabled_directions="Forward,Backward"
        ),
        Camera(
            id=4,
            code="CAM-LHR-ENT01",
            name="Plaza East Gate Entry",
            site_id=31,
            location="East Gate",
            camera_type="Fixed CCTV",
            source_type="Synthetic CCTV",
            stream_url="mock://stream/cam-4",
            stream_status="Online",
            ai_processing="Running",
            config_status="Configured",
            fps=15.0,
            resolution="1920x1080",
            expected_fps=25,
            orientation="Overhead Gate View",
            manufacturer="Uniview Smart Series",
            model="IPC2324EBR-DPZ28",
            enabled_directions="Forward,Backward,Left"
        )
    ]
    for c in cameras:
        db.add(c)
    db.commit()

    # 4. Default AI Configurations (PRD Section 5)
    # Pre-configure Camera 1 with an entrance counting line and entry ROI
    regions_cam1 = [
        {
            "id": "reg_entry_zone",
            "name": "Entrance Gateway Zone",
            "type": "polygon",
            "role": "entrance",
            "points": [
                {"x": 0.25, "y": 0.20},
                {"x": 0.75, "y": 0.20},
                {"x": 0.78, "y": 0.85},
                {"x": 0.22, "y": 0.85}
            ]
        },
        {
            "id": "reg_exclusion_booth",
            "name": "Security Kiosk Exclusion",
            "type": "exclusion",
            "role": "exclusion",
            "points": [
                {"x": 0.47, "y": 0.44},
                {"x": 0.53, "y": 0.44},
                {"x": 0.53, "y": 0.56},
                {"x": 0.47, "y": 0.56}
            ]
        }
    ]

    counting_lines_cam1 = [
        {
            "id": "line_north_gate",
            "name": "Gate Line A (Entry/Exit)",
            "p1": {"x": 0.24, "y": 0.52},
            "p2": {"x": 0.76, "y": 0.52},
            "enabled_directions": ["Forward", "Backward", "Left", "Right"]
        }
    ]

    rules_cam1 = [
        {
            "id": "R001",
            "line_id": "line_north_gate",
            "direction": "Forward",
            "action": "Increment Forward",
            "vehicle_classes": list(DEFAULT_ENABLED_CLASSES)
        },
        {
            "id": "R002",
            "line_id": "line_north_gate",
            "direction": "Backward",
            "action": "Increment Backward",
            "vehicle_classes": list(DEFAULT_ENABLED_CLASSES)
        }
    ]

    ai_conf1 = AIConfiguration(
        camera_id=1,
        version=1,
        name="North Gate Primary Counting Calibration",
        status="Published",
        creator_name="Hamza Tariq",
        change_reason="Initial baseline configuration with security booth exclusion",
        confidence_threshold=0.45,
        iou_threshold=0.50,
        tracking_max_age=30,
        deduplication_seconds=3.0,
        enabled_classes=DEFAULT_ENABLED_CLASSES_CSV,
        regions_json=json.dumps(regions_cam1),
        counting_lines_json=json.dumps(counting_lines_cam1),
        counting_rules_json=json.dumps(rules_cam1),
        created_at=datetime.utcnow() - timedelta(days=2),
        published_at=datetime.utcnow() - timedelta(days=2)
    )
    db.add(ai_conf1)

    # Pre-configure Camera 2
    ai_conf2 = AIConfiguration(
        camera_id=2,
        version=1,
        name="South Exit Lane Calibration",
        status="Published",
        creator_name="Hamza Tariq",
        change_reason="Standard exit detection calibration",
        confidence_threshold=0.45,
        iou_threshold=0.50,
        tracking_max_age=30,
        deduplication_seconds=3.0,
        enabled_classes=DEFAULT_ENABLED_CLASSES_CSV,
        regions_json=json.dumps(regions_cam1),
        counting_lines_json=json.dumps(counting_lines_cam1),
        counting_rules_json=json.dumps(rules_cam1),
        created_at=datetime.utcnow() - timedelta(days=2),
        published_at=datetime.utcnow() - timedelta(days=2)
    )
    db.add(ai_conf2)
    db.commit()

    # 5. Historical Vehicle Events (PRD Section 5.6 & 9)
    now = datetime.utcnow()
    classes = ["car", "car", "car", "van", "motorcycle", "truck"]
    directions = ["Forward", "Forward", "Backward", "Right"]
    
    events_to_add = []
    for i in range(1, 45):
        event_time = now - timedelta(minutes=random.randint(2, 480))
        v_class = random.choice(classes)
        v_dir = random.choice(directions)
        conf = round(random.uniform(0.85, 0.99), 2)
        plate = f"KHI-{random.randint(100, 999)}"

        ev = VehicleEvent(
            event_code=f"EVT-{event_time.strftime('%Y%m%d')}-{1000 + i}",
            site_id=30,  # cameras 1 and 2 belong to site 30
            camera_id=1 if v_dir == "Forward" else 2,
            config_version=1,
            tracking_id=i,
            vehicle_class=v_class,
            direction=v_dir,
            region_id="reg_entry_zone",
            rule_id="R001" if v_dir == "Forward" else "R002",
            confidence=conf,
            license_plate=plate,
            snapshot_url=None,
            timestamp=event_time,
            review_status="Reviewed" if i > 15 else "Unreviewed"
        )
        events_to_add.append(ev)

    for ev in events_to_add:
        db.add(ev)
    db.commit()

    # 6. Parking Tickets (Format: AI{company}S{site}Y{year}{increment}, e.g. AI7S30Y26149782)
    tickets = [
        ParkingTicket(
            ticket_number="AI7S30Y26149782",
            site_id=30,
            company_id=7,
            entry_camera_id=1,
            exit_camera_id=2,
            vehicle_registration="KHI-412",
            vehicle_type="car",
            entry_time=now - timedelta(hours=3, minutes=15),
            exit_time=now - timedelta(minutes=45),
            duration_minutes=150,
            amount=200.0,
            payment_status="Paid",
            ticket_status="Closed",
            ai_match_status="Matched",
            match_confidence=0.96
        ),
        ParkingTicket(
            ticket_number="AI7S30Y26149783",
            site_id=30,
            company_id=7,
            entry_camera_id=1,
            exit_camera_id=None,
            vehicle_registration="LHR-789",
            vehicle_type="car",
            entry_time=now - timedelta(hours=1, minutes=30),
            duration_minutes=90,
            amount=150.0,
            payment_status="Paid",
            ticket_status="Active",
            ai_match_status="Matched",
            match_confidence=0.94
        ),
        ParkingTicket(
            ticket_number="AI7S31Y26149784",
            site_id=31,
            company_id=7,
            entry_camera_id=4,
            exit_camera_id=None,
            vehicle_registration="ISB-554",
            vehicle_type="van",
            entry_time=now - timedelta(minutes=40),
            duration_minutes=40,
            amount=150.0,
            payment_status="Paid",
            ticket_status="Active",
            ai_match_status="Matched",
            match_confidence=0.91
        ),
        ParkingTicket(
            ticket_number="AI7S35Y26149785",
            site_id=35,
            company_id=7,
            entry_camera_id=6,
            exit_camera_id=None,
            vehicle_registration="ABC-992",
            vehicle_type="motorcycle",
            entry_time=now - timedelta(minutes=15),
            duration_minutes=15,
            amount=50.0,
            payment_status="Paid",
            ticket_status="Active",
            ai_match_status="Review Required",
            match_confidence=0.35,
            discrepancy_type="ticket_without_event",
            reconciliation_notes="PMS ticket issued at kiosk without verified AI camera crossing."
        )
    ]
    for t in tickets:
        db.add(t)
    db.commit()

    # 8. Initial Audit Logs (PRD Section 12.2) - written through the audit service so they join
    #    the tamper-evident hash chain like every other record.
    from .services.audit_service import log_audit_event
    seed_admin = db.query(User).filter(User.username == "admin").first()
    log_audit_event(db, "AI_CONFIG_PUBLISH", "AIConfiguration", resource_id="1", actor=seed_admin,
                    details={"camera_id": 1, "version": 1}, ip_address="system")
    log_audit_event(db, "CAMERA_REGISTER", "Camera", resource_id="1", actor=seed_admin,
                    details={"code": "CAM-KHI-ENT01"}, ip_address="system")

    print("PMS AI initial database seeding complete!")
