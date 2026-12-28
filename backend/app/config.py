import json
import os
import secrets
from pathlib import Path
from urllib.parse import quote_plus

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
CLIPS_DIR = DATA_DIR / "clips"
# Clean (no overlay) image of each counted vehicle, and operator-labelled copies
# of them sorted by vehicle class, for training a better classifier.
CROPS_DIR = DATA_DIR / "crops"
TRAINING_DIR = DATA_DIR / "training"
# Vehicle type refiner: the published model, its training runs and status.
TYPE_REFINER_DIR = DATA_DIR / "models"

SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)
CLIPS_DIR.mkdir(parents=True, exist_ok=True)

# Values that must never be used as real secrets (old in-code defaults and the
# placeholders from parkai.env.example).
_INSECURE_SECRETS = {
    "",
    "pms-ai-super-secret-jwt-key-2026-ajcl-immense-code",
    "pms-local-camera-ai-service-token",
    "REPLACE_WITH_A_LONG_RANDOM_SECRET",
    "REPLACE_WITH_A_DIFFERENT_LONG_RANDOM_SECRET",
    "REPLACE_WITH_A_THIRD_LONG_RANDOM_SECRET",
    "REPLACE_WITH_A_FOURTH_LONG_RANDOM_SECRET",
}
_SECRETS_FILE = DATA_DIR / ".service_secrets.json"


def _load_secret(env_name: str) -> str:
    """Secret from the environment, else a random one persisted in data/.service_secrets.json.

    The file is shared by the API and the camera/AI service on the same machine, so both
    processes agree on the internal token without any configuration.
    """
    value = os.getenv(env_name, "").strip()
    if value and value not in _INSECURE_SECRETS:
        return value

    for _ in range(3):
        try:
            stored = json.loads(_SECRETS_FILE.read_text(encoding="utf-8"))
        except FileNotFoundError:
            stored = None
        except (OSError, ValueError):
            stored = {}
        if stored is not None and stored.get(env_name):
            return stored[env_name]

        stored = stored or {}
        stored[env_name] = secrets.token_urlsafe(48)
        try:
            if not _SECRETS_FILE.exists():
                # Exclusive create: if the other service wins the race, re-read its file.
                with open(_SECRETS_FILE, "x", encoding="utf-8") as fh:
                    json.dump(stored, fh)
            else:
                _SECRETS_FILE.write_text(json.dumps(stored), encoding="utf-8")
            return stored[env_name]
        except FileExistsError:
            continue
    raise RuntimeError(f"Could not load or create {env_name}; set it in the environment.")


class Settings:
    PROJECT_NAME: str = "PMS AI - AI-Powered Parking Management System"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    SECRET_KEY: str = _load_secret("SECRET_KEY")
    ALGORITHM: str = "HS256"
    # A.8.5: sessions end after one working shift by default.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", str(60 * 10)))
    
    # XAMPP application database. Keep this separate from the authoritative PMS database below.
    MYSQL_APP_HOST: str = os.getenv("MYSQL_APP_HOST", "127.0.0.1")
    MYSQL_APP_PORT: int = int(os.getenv("MYSQL_APP_PORT", "3306"))
    MYSQL_APP_USER: str = os.getenv("MYSQL_APP_USER", "root")
    MYSQL_APP_PASSWORD: str = os.getenv("MYSQL_APP_PASSWORD", "")
    MYSQL_APP_DATABASE: str = os.getenv("MYSQL_APP_DATABASE", "pms_ai")
    _mysql_app_url = (
        f"mysql+pymysql://{quote_plus(MYSQL_APP_USER)}:{quote_plus(MYSQL_APP_PASSWORD)}"
        f"@{MYSQL_APP_HOST}:{MYSQL_APP_PORT}/{MYSQL_APP_DATABASE}?charset=utf8mb4"
    )
    DATABASE_URL: str = os.getenv("DATABASE_URL", _mysql_app_url)
    
    # Authoritative MySQL PMS Database (for parking_site & parking_token)
    MYSQL_PMS_HOST: str = os.getenv("MYSQL_PMS_HOST", "127.0.0.1")
    MYSQL_PMS_PORT: int = int(os.getenv("MYSQL_PMS_PORT", "3306"))
    MYSQL_PMS_USER: str = os.getenv("MYSQL_PMS_USER", "root")
    MYSQL_PMS_PASSWORD: str = os.getenv("MYSQL_PMS_PASSWORD", "")
    MYSQL_PMS_DATABASE: str = os.getenv("MYSQL_PMS_DATABASE", "pms")
    
    # CORS
    BACKEND_CORS_ORIGINS: list = ["*"]
    CAMERA_AI_SERVICE_URL: str = os.getenv("CAMERA_AI_SERVICE_URL", "http://127.0.0.1:9001")
    # Public URL used only in redirects sent to browsers. Keep service-to-service
    # requests on CAMERA_AI_SERVICE_URL so they can stay on the private network.
    CAMERA_AI_PUBLIC_URL: str = os.getenv(
        "CAMERA_AI_PUBLIC_URL", CAMERA_AI_SERVICE_URL
    ).rstrip("/")
    CAMERA_AI_HOST: str = os.getenv("CAMERA_AI_HOST", "127.0.0.1")
    CAMERA_AI_PORT: int = int(os.getenv("CAMERA_AI_PORT", "9001"))
    API_HOST: str = os.getenv("API_HOST", "127.0.0.1")
    API_PORT: int = int(os.getenv("API_PORT", "9000"))
    INTERNAL_SERVICE_TOKEN: str = _load_secret("PMS_INTERNAL_SERVICE_TOKEN")
    
    # ---- Database migrations (run automatically on every start) ----
    # AUTO_MIGRATE=0: refuse to start on an out-of-date schema instead of migrating it.
    AUTO_MIGRATE: bool = os.getenv("AUTO_MIGRATE", "1").strip().lower() in {"1", "true", "yes"}
    # Backup before changing the schema: auto (backup if mysqldump is available) | required | off.
    MIGRATION_BACKUP: str = os.getenv("MIGRATION_BACKUP", "auto").strip().lower()

    # ---- Information security controls (ISO 27001 Annex A) ----
    # A.8.9 configuration: "production" disables the interactive API docs.
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development").strip().lower()
    # A.8.20 network security: browser origins allowed to call the API.
    CORS_ORIGINS: list = [
        o.strip() for o in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,https://parkai.immensecode.ai",
        ).split(",") if o.strip()
    ]
    # A.8.5 secure authentication
    PASSWORD_MIN_LENGTH: int = int(os.getenv("PASSWORD_MIN_LENGTH", "12"))
    LOGIN_MAX_FAILED_ATTEMPTS: int = int(os.getenv("LOGIN_MAX_FAILED_ATTEMPTS", "5"))
    LOGIN_LOCKOUT_MINUTES: int = int(os.getenv("LOGIN_LOCKOUT_MINUTES", "15"))
    LOGIN_RATE_LIMIT_PER_IP: int = int(os.getenv("LOGIN_RATE_LIMIT_PER_IP", "20"))  # attempts / 5 minutes
    # A.8.5 multi-factor authentication: roles that must enrol TOTP before using the system.
    MFA_REQUIRED_ROLES: list = [
        r.strip() for r in os.getenv("MFA_REQUIRED_ROLES", "Super Admin,Administrator").split(",") if r.strip()
    ]
    MFA_ISSUER: str = os.getenv("MFA_ISSUER", "PMS AI")
    MFA_ENCRYPTION_KEY: str = _load_secret("MFA_ENCRYPTION_KEY")
    # A.8.3 / A.8.12: short-lived signed token for <img>/<video>/WebSocket media URLs.
    MEDIA_TOKEN_SECRET: str = _load_secret("MEDIA_TOKEN_SECRET")
    MEDIA_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("MEDIA_TOKEN_EXPIRE_MINUTES", "15"))
    # A.8.15 / A.8.16: copy of every audit record outside the database. JSON lines to a rotating
    # file (empty = off) and, optionally, to a syslog/SIEM collector (host:port, UDP unless tcp://).
    AUDIT_LOG_FILE: str = os.getenv("AUDIT_LOG_FILE", str(DATA_DIR / "audit" / "audit.jsonl"))
    AUDIT_SYSLOG_ADDRESS: str = os.getenv("AUDIT_SYSLOG_ADDRESS", "")
    # A.8.10 information deletion: snapshot evidence older than this is purged (0 = keep forever).
    SNAPSHOT_RETENTION_DAYS: int = int(os.getenv("SNAPSHOT_RETENTION_DAYS", "0"))
    # Trust X-Forwarded-For from the reverse proxy when recording client IPs in audit logs.
    TRUST_PROXY_HEADERS: bool = os.getenv("TRUST_PROXY_HEADERS", "1").strip().lower() in {"1", "true", "yes"}

    # Site & vehicle-type pricing sync (PMS public-info API)
    SITE_PRICING_SYNC_URL: str = os.getenv(
        "SITE_PRICING_SYNC_URL",
        "https://api-pms-nestjs.smartparkings.com.pk/api/parking-sites/public-info",
    )
    SITE_PRICING_SYNC_ENABLED: bool = os.getenv("SITE_PRICING_SYNC_ENABLED", "1").strip().lower() in {"1", "true", "yes"}
    SITE_PRICING_SYNC_INTERVAL_MINUTES: float = float(os.getenv("SITE_PRICING_SYNC_INTERVAL_MINUTES", "15"))
    SITE_PRICING_SYNC_TIMEOUT_SEC: float = float(os.getenv("SITE_PRICING_SYNC_TIMEOUT_SEC", "20"))
    # Ticket amount when a site has no synced price for the vehicle type.
    DEFAULT_TICKET_AMOUNT: float = float(os.getenv("DEFAULT_TICKET_AMOUNT", "0"))
    # Maps AI detector classes to PMS vehicle type names ("detected:pms,..."), used when a
    # site has no price under the detected name itself. suv keeps the price it
    # got before YOLOE split it out of car; pickup and rickshaw are charged the car price;
    # bus and truck, when a site has no price for them, the van price.
    VEHICLE_TYPE_ALIASES: str = os.getenv(
        "VEHICLE_TYPE_ALIASES",
        "motorcycle:bike,motorbike:bike,scooter:bike,truck:van,bus:van,minibus:van,suv:car,jeep:car,pickup:car,rickshaw:car",
    )

    # AI Defaults
    DEFAULT_CONFIDENCE_THRESHOLD: float = 0.45
    DEFAULT_IOU_THRESHOLD: float = 0.50
    DEFAULT_TRACKING_MAX_AGE: int = 30
    DEFAULT_DEDUPLICATION_SECONDS: float = 3.0
    
    # Video simulation / worker settings
    WORKER_SIMULATION_FPS: int = 15

    # AI load limits. YOLO runs on every processed frame of every camera, so on a CPU-only
    # server these decide how much CPU is left for the API, MySQL and the web server.
    # Detection model, shared by every camera. YOLOE (open-vocabulary) weights are told which
    # vehicle types to find by text prompt (app/vehicle_classes.py); the first load downloads
    # the weights and a text encoder, so it needs internet once. Larger = more accurate, slower:
    # yoloe-26s-seg.pt (~2x faster) misreads many cars as vans on this site's cameras, so 26l is the default.
    AI_MODEL: str = os.getenv("AI_MODEL", "yoloe-26l-seg.pt").strip() or "yoloe-26l-seg.pt"
    # COCO model used if the YOLOE model cannot load (sees car, bike, van/bus, truck only).
    AI_FALLBACK_MODEL: str = os.getenv("AI_FALLBACK_MODEL", "yolov8n.pt").strip() or "yolov8n.pt"
    # AI_DEVICE: blank = auto (GPU if PyTorch sees one), "cpu", or a GPU index such as "0".
    AI_DEVICE: str = os.getenv("AI_DEVICE", "").strip()
    # CPU threads PyTorch may use for inference (default: half the logical CPUs).
    AI_TORCH_THREADS: int = max(1, int(os.getenv("AI_TORCH_THREADS", "0") or 0) or (os.cpu_count() or 2) // 2)
    # Frames per second each camera is analysed and streamed at (1-30).
    AI_MAX_FPS: float = min(30.0, max(1.0, float(os.getenv("AI_MAX_FPS", "15") or 15)))

    # Vehicle type refiner (app/ai_engine/type_refiner.py): a small classifier
    # retrained from operators' vehicle-type corrections every
    # TYPE_REFINER_TRAIN_HOURS. A new model is published only if it beats the
    # detector on held-out corrections; until then nothing changes.
    TYPE_REFINER_ENABLED: bool = os.getenv("TYPE_REFINER_ENABLED", "1").strip().lower() in {"1", "true", "yes"}
    TYPE_REFINER_TRAIN_HOURS: float = max(0.5, float(os.getenv("TYPE_REFINER_TRAIN_HOURS", "6") or 6))
    # Types the refiner may re-decide between (each needs TYPE_REFINER_MIN_PER_CLASS examples).
    TYPE_REFINER_CLASSES: str = os.getenv("TYPE_REFINER_CLASSES", "car,van,rickshaw")
    TYPE_REFINER_MIN_PER_CLASS: int = max(5, int(os.getenv("TYPE_REFINER_MIN_PER_CLASS", "15") or 15))
    TYPE_REFINER_MIN_CONF: float = float(os.getenv("TYPE_REFINER_MIN_CONF", "0.6") or 0.6)
    # 0 (default): the refiner decides a vehicle's type once, on the crop taken when it
    # is counted. 1: also re-decide every detection on every frame (the old behaviour).
    TYPE_REFINER_PER_FRAME: bool = os.getenv("TYPE_REFINER_PER_FRAME", "0").strip().lower() in {"1", "true", "yes"}
    TYPE_REFINER_IMGSZ: int = int(os.getenv("TYPE_REFINER_IMGSZ", "224") or 224)
    TYPE_REFINER_BASE_MODEL: str = os.getenv("TYPE_REFINER_BASE_MODEL", "yolo11n-cls.pt")

    # Live feed (MJPEG) bandwidth. Every open camera tile is a separate stream to every viewer,
    # so these decide how much of the server's upload bandwidth the feeds use. They do not
    # affect AI analysis, evidence snapshots or AI Studio frames.
    STREAM_MAX_FPS: float = min(30.0, max(1.0, float(os.getenv("STREAM_MAX_FPS", "8") or 8)))
    STREAM_MAX_WIDTH: int = max(320, int(os.getenv("STREAM_MAX_WIDTH", "960") or 960))
    STREAM_JPEG_QUALITY: int = min(95, max(30, int(os.getenv("STREAM_JPEG_QUALITY", "65") or 65)))
    ALERT_CAMERA_OFFLINE_THRESHOLD_SEC: int = 30

settings = Settings()
