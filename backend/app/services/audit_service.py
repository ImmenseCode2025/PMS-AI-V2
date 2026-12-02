import hashlib
import json
import logging
import logging.handlers
import socket
import threading
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, Any, List

from sqlalchemy.orm import Session

from ..config import settings
from ..models.audit import AuditLog
from ..models.user import User
from ..request_context import current_client_ip

logger = logging.getLogger("audit_service")

GENESIS_HASH = "0" * 64
_chain_lock = threading.Lock()

# --------------------------------------------------------------------------- #
# External copy of the audit trail (file and/or syslog/SIEM)
# --------------------------------------------------------------------------- #
_shipper = logging.getLogger("pms.audit.ship")
_shipper.propagate = False
_shipper_ready = False


def _setup_shipper() -> None:
    global _shipper_ready
    if _shipper_ready:
        return
    _shipper_ready = True
    _shipper.setLevel(logging.INFO)
    if settings.AUDIT_LOG_FILE:
        try:
            path = Path(settings.AUDIT_LOG_FILE)
            path.parent.mkdir(parents=True, exist_ok=True)
            handler = logging.handlers.RotatingFileHandler(path, maxBytes=20 * 1024 * 1024, backupCount=50, encoding="utf-8")
            handler.setFormatter(logging.Formatter("%(message)s"))
            _shipper.addHandler(handler)
        except OSError as exc:
            logger.error("Audit file shipping disabled: %s", exc)
    address = settings.AUDIT_SYSLOG_ADDRESS.strip()
    if address:
        try:
            use_tcp = address.startswith("tcp://")
            host, _, port = address.replace("tcp://", "").replace("udp://", "").rpartition(":")
            handler = logging.handlers.SysLogHandler(
                address=(host, int(port)),
                facility=logging.handlers.SysLogHandler.LOG_AUTH,
                socktype=socket.SOCK_STREAM if use_tcp else socket.SOCK_DGRAM,
            )
            handler.setFormatter(logging.Formatter("pms-ai-audit: %(message)s"))
            _shipper.addHandler(handler)
        except (OSError, ValueError) as exc:
            logger.error("Audit syslog shipping disabled (%s): %s", address, exc)


def _ship(entry: AuditLog) -> None:
    try:
        _setup_shipper()
        if not _shipper.handlers:
            return
        message = json.dumps({
            "id": entry.id, "timestamp": entry.timestamp.isoformat() if entry.timestamp else None,
            "action": entry.action, "outcome": entry.outcome, "resource_type": entry.resource_type,
            "resource_id": entry.resource_id, "actor_id": entry.actor_id, "actor_name": entry.actor_name,
            "actor_role": entry.actor_role, "ip_address": entry.ip_address, "details": entry.details_json,
            "prev_hash": entry.prev_hash, "entry_hash": entry.entry_hash,
        }, ensure_ascii=False, default=str)
        # Hand the record straight to the handlers so the external copy cannot be switched off
        # by logging configuration (levels, logging.disable) elsewhere in the process.
        record = _shipper.makeRecord(_shipper.name, logging.INFO, __file__, 0, message, None, None)
        for handler in _shipper.handlers:
            handler.handle(record)
    except Exception as exc:  # shipping must never break the request
        logger.error("Audit shipping failed: %s", exc)


def compute_entry_hash(entry: AuditLog, prev_hash: str) -> str:
    """SHA-256 over the record's content and the previous record's hash."""
    ts = entry.timestamp.replace(microsecond=0).isoformat() if entry.timestamp else ""
    canonical = json.dumps([
        prev_hash, entry.actor_id, entry.actor_name, entry.actor_role, entry.action,
        entry.resource_type, entry.resource_id, entry.details_json, entry.outcome,
        entry.ip_address, ts,
    ], separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _last_hash(db: Session) -> str:
    query = db.query(AuditLog.entry_hash).filter(AuditLog.entry_hash.isnot(None)).order_by(AuditLog.id.desc())
    if db.bind is not None and db.bind.dialect.name != "sqlite":
        # Serialise chain appends across connections/processes (InnoDB row lock until commit).
        query = query.with_for_update()
    row = query.first()
    return row[0] if row else GENESIS_HASH


def log_audit_event(
    db: Session,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    actor: Optional[User] = None,
    details: Optional[Dict[str, Any]] = None,
    outcome: str = "Success",
    ip_address: Optional[str] = None,
    commit: bool = True
) -> AuditLog:
    try:
        with _chain_lock:
            audit = AuditLog(
                actor_id=actor.id if actor else None,
                actor_name=actor.full_name if actor else "System",
                actor_role=actor.role if actor else "System",
                action=action,
                resource_type=resource_type,
                resource_id=str(resource_id)[:50] if resource_id is not None else None,
                details_json=json.dumps(details or {}, default=str),
                outcome=outcome,
                ip_address=(ip_address or current_client_ip())[:50],
                # MySQL DATETIME drops microseconds; hash exactly what is stored.
                timestamp=datetime.utcnow().replace(microsecond=0),
            )
            audit.prev_hash = _last_hash(db)
            audit.entry_hash = compute_entry_hash(audit, audit.prev_hash)
            db.add(audit)
            if not commit:
                # Caller owns the transaction (e.g. a batch sync); it will commit.
                db.flush()
                _ship(audit)
                return audit
            db.commit()
        db.refresh(audit)
        _ship(audit)
        return audit
    except Exception as e:
        logger.error(f"Failed to record audit log: {e}")
        db.rollback()
        return None


def verify_audit_chain(db: Session, batch_size: int = 5000) -> Dict[str, Any]:
    """Recomputes every hash. Reports modified records and broken links (deleted/inserted records)."""
    result: Dict[str, Any] = {"checked": 0, "legacy_unhashed": 0, "valid": True, "problems": []}
    expected_prev: Optional[str] = None
    last_id = 0
    while True:
        rows: List[AuditLog] = (
            db.query(AuditLog).filter(AuditLog.id > last_id).order_by(AuditLog.id.asc()).limit(batch_size).all()
        )
        if not rows:
            break
        for row in rows:
            last_id = row.id
            if not row.entry_hash:
                if expected_prev is None:
                    result["legacy_unhashed"] += 1  # written before the chain existed
                    continue
                result["problems"].append({"id": row.id, "issue": "record without hash inside the chain"})
                continue
            result["checked"] += 1
            if expected_prev is not None and row.prev_hash != expected_prev:
                result["problems"].append({"id": row.id, "issue": "chain link broken (a record was deleted or inserted)"})
            if compute_entry_hash(row, row.prev_hash or GENESIS_HASH) != row.entry_hash:
                result["problems"].append({"id": row.id, "issue": "record content was modified"})
            expected_prev = row.entry_hash
        if len(result["problems"]) > 200:
            result["problems"] = result["problems"][:200]
            result["truncated"] = True
            break
    result["valid"] = not result["problems"]
    return result
