from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from typing import List, Optional

from ..database import get_db
from ..models.audit import AuditLog
from ..models.user import User
from ..services.auth_service import get_current_user, require_role
from ..services.audit_service import log_audit_event, verify_audit_chain

router = APIRouter(prefix="/audit-logs", tags=["Audit Logs"])

@router.get("")
def list_audit_logs(
    action: Optional[str] = Query(None),
    resource_type: Optional[str] = Query(None),
    limit: int = Query(50, le=500),
    offset: int = Query(0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Auditor"]))
):
    query = db.query(AuditLog)
    if action:
        query = query.filter(AuditLog.action == action)
    if resource_type:
        query = query.filter(AuditLog.resource_type == resource_type)

    logs = query.order_by(AuditLog.timestamp.desc()).offset(offset).limit(limit).all()
    return [
        {
            "id": l.id,
            "actor_id": l.actor_id,
            "actor_name": l.actor_name,
            "actor_role": l.actor_role,
            "action": l.action,
            "resource_type": l.resource_type,
            "resource_id": l.resource_id,
            "details": l.details_json,
            "outcome": l.outcome,
            "ip_address": l.ip_address,
            "timestamp": l.timestamp.isoformat() if l.timestamp else None
        }
        for l in logs
    ]


@router.get("/verify")
def verify_audit_log_integrity(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Auditor"]))
):
    """ISO 27001 A.8.15: recomputes the audit hash chain and reports tampering."""
    result = verify_audit_chain(db)
    log_audit_event(db, "AUDIT_CHAIN_VERIFY", "AuditLog", actor=current_user,
                    outcome="Success" if result["valid"] else "Failure",
                    details={"checked": result["checked"], "problems": len(result["problems"])})
    return result
