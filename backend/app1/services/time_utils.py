from datetime import datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

DEFAULT_TIME_ZONE = "Asia/Karachi"


def local_day_start_utc(time_zone: Optional[str] = None) -> datetime:
    """Naive UTC datetime of today's local midnight (event timestamps are stored as naive UTC)."""
    try:
        tz = ZoneInfo(time_zone or DEFAULT_TIME_ZONE)
    except Exception:
        tz = ZoneInfo(DEFAULT_TIME_ZONE)
    local_start = datetime.now(timezone.utc).astimezone(tz).replace(hour=0, minute=0, second=0, microsecond=0)
    return local_start.astimezone(timezone.utc).replace(tzinfo=None)
