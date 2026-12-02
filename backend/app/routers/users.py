from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List

from ..database import get_db
from ..models.user import User
from ..schemas import UserCreate, UserResponse, UserUpdate
from ..services.auth_service import (
    hash_password, get_current_user, require_role, ROLE_PERMISSIONS,
    enforce_password_policy, revoke_user_sessions,
)
from pydantic import BaseModel
from datetime import datetime
from ..services.audit_service import log_audit_event

router = APIRouter(prefix="", tags=["Users & Access Management"])

@router.get("/roles")
def get_roles():
    return {
        "roles": [
            {"role": "Super Admin", "description": "Full access to all sites, cameras, configurations, analytics, settings, and audit logs."},
            {"role": "Administrator", "description": "Manage resources within assigned administrative scope."},
            {"role": "Site Manager", "description": "Manage assigned sites, cameras, analytics, tickets, and reports."},
            {"role": "Monitoring Operator", "description": "View live feeds, monitor events, and access permitted ticket records."},
            {"role": "Analyst", "description": "View dashboards, historical analytics, reports, and authorized exports."},
            {"role": "Auditor", "description": "View authorized records, reports, and audit history without changing configurations."}
        ],
        "permissions_matrix": ROLE_PERMISSIONS
    }

@router.get("/users", response_model=List[UserResponse])
def list_users(db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator"]))):
    return db.query(User).all()

@router.post("/users", response_model=UserResponse)
def create_user(payload: UserCreate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator"]))):
    if payload.role not in ROLE_PERMISSIONS:
        raise HTTPException(status_code=400, detail="Select a valid access role")
    if current_user.role != "Super Admin" and payload.role == "Super Admin":
        raise HTTPException(status_code=403, detail="Only a Super Admin can assign the Super Admin role")
    existing = db.query(User).filter((User.username == payload.username) | (User.email == payload.email)).first()
    if existing:
        raise HTTPException(status_code=400, detail="Username or email already exists")
    enforce_password_policy(payload.password, payload.username, payload.email)

    user = User(
        username=payload.username,
        email=payload.email,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        role=payload.role,
        is_active=payload.is_active,
        assigned_site_ids=payload.assigned_site_ids or "[]",
        # A password chosen by an administrator is temporary: the user sets their own at first sign-in.
        must_change_password=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    log_audit_event(
        db=db,
        action="USER_CREATE",
        resource_type="User",
        resource_id=str(user.id),
        actor=current_user,
        details={"username": user.username, "role": user.role}
    )
    return user

@router.put("/users/{user_id}", response_model=UserResponse)
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_role(["Super Admin", "Administrator"]))):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if current_user.role != "Super Admin" and user.role == "Super Admin":
        raise HTTPException(status_code=403, detail="Only a Super Admin can manage the Super Admin account")
    if payload.role is not None and payload.role not in ROLE_PERMISSIONS:
        raise HTTPException(status_code=400, detail="Select a valid access role")
    if current_user.role != "Super Admin" and payload.role == "Super Admin":
        raise HTTPException(status_code=403, detail="Only a Super Admin can assign the Super Admin role")
    if user.id == current_user.id and (payload.role is not None or payload.is_active is False):
        raise HTTPException(status_code=400, detail="You cannot change your own role or deactivate your own account")

    if payload.email is not None:
        if db.query(User.id).filter(User.email == payload.email, User.id != user.id).first():
            raise HTTPException(status_code=400, detail="Email is already used by another account")
        user.email = payload.email
    if payload.full_name is not None:
        user.full_name = payload.full_name
    # Access changes take effect immediately: existing sessions are revoked.
    access_changed = (
        (payload.role is not None and payload.role != user.role)
        or (payload.is_active is False and user.is_active)
        or (payload.assigned_site_ids is not None and payload.assigned_site_ids != user.assigned_site_ids)
    )
    if payload.role is not None:
        user.role = payload.role
    if payload.is_active is not None:
        user.is_active = payload.is_active
    if payload.assigned_site_ids is not None:
        user.assigned_site_ids = payload.assigned_site_ids
    if access_changed:
        revoke_user_sessions(user)
    db.commit()
    db.refresh(user)

    log_audit_event(
        db=db,
        action="USER_UPDATE",
        resource_type="User",
        resource_id=str(user.id),
        actor=current_user,
        details={"username": user.username, "role": user.role, "is_active": user.is_active}
    )
    return user


class AdminPasswordReset(BaseModel):
    new_password: str


def _managed_user(db: Session, user_id: int, current_user: User) -> User:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if current_user.role != "Super Admin" and user.role == "Super Admin":
        raise HTTPException(status_code=403, detail="Only a Super Admin can manage the Super Admin account")
    return user


@router.post("/users/{user_id}/reset-password")
def admin_reset_password(
    user_id: int,
    payload: AdminPasswordReset,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator"])),
):
    """Sets a temporary password; the user must change it at next sign-in. Unlocks the account."""
    user = _managed_user(db, user_id, current_user)
    enforce_password_policy(payload.new_password, user.username, user.email)
    user.hashed_password = hash_password(payload.new_password)
    user.must_change_password = True
    user.password_changed_at = datetime.utcnow()
    user.failed_login_attempts = 0
    user.locked_until = None
    revoke_user_sessions(user)
    db.commit()
    log_audit_event(db, "USER_PASSWORD_RESET", "User", resource_id=str(user.id), actor=current_user,
                    details={"username": user.username})
    return {"message": f"Temporary password set for {user.username}; they must change it at next sign-in."}


@router.post("/users/{user_id}/unlock")
def unlock_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator"])),
):
    user = _managed_user(db, user_id, current_user)
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()
    log_audit_event(db, "USER_UNLOCK", "User", resource_id=str(user.id), actor=current_user,
                    details={"username": user.username})
    return {"message": f"{user.username} unlocked"}


@router.post("/users/{user_id}/reset-mfa")
def reset_user_mfa(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator"])),
):
    """For a lost authenticator: clears MFA so the user re-enrols at next sign-in. Sessions are revoked."""
    user = _managed_user(db, user_id, current_user)
    if user.id == current_user.id:
        raise HTTPException(status_code=403, detail="Ask another administrator to reset your own two-factor authentication")
    if current_user.role != "Super Admin" and user.role == "Administrator":
        raise HTTPException(status_code=403, detail="Only a Super Admin can reset an Administrator's two-factor authentication")
    user.mfa_enabled = False
    user.mfa_secret_enc = None
    user.mfa_pending_secret_enc = None
    user.mfa_recovery_codes = None
    user.mfa_last_used_step = None
    revoke_user_sessions(user)
    db.commit()
    log_audit_event(db, "USER_MFA_RESET", "User", resource_id=str(user.id), actor=current_user,
                    details={"username": user.username})
    return {"message": f"Two-factor authentication reset for {user.username}; they will enrol again at next sign-in."}
