from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from typing import Optional, Dict

from ..database import get_db
from ..models.user import User
from ..services.auth_service import get_current_user, require_role, ensure_site_access, get_user_site_ids
from ..services.reconciliation_service import run_ticket_reconciliation
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="/reconciliation", tags=["AI Ticket Reconciliation"])

@router.get("")
def get_reconciliation_summary(site_id: Optional[int] = Query(None), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    # Read-only preview; only POST /run writes match results.
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    result = run_ticket_reconciliation(db, site_id, persist=False, site_ids=get_user_site_ids(current_user))
    return result

@router.post("/run")
def trigger_reconciliation(site_id: Optional[int] = Query(None), db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager"]))):
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    result = run_ticket_reconciliation(db, site_id, site_ids=get_user_site_ids(current_user))
    log_audit_event(
        db=db,
        action="TICKET_RECONCILIATION_RUN",
        resource_type="ParkingTicket",
        actor=current_user,
        details={"matched": result["matched"], "review_required": result["review_required"]}
    )
    return {
        "status": "Success",
        "message": f"Reconciliation completed: {result['matched']} matched, {result['review_required']} flagged for review.",
        "results": result
    }
