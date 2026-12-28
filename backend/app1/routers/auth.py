from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models.audit import AuditLog
from ..models.user import User
from ..request_context import current_client_ip
from ..schemas import LoginRequest
from ..services import mfa_service
from ..services.alert_service import create_alert
from ..services.audit_service import log_audit_event
from ..services.auth_service import (
    create_access_token,
    create_media_token,
    create_mfa_challenge_token,
    decode_mfa_challenge_token,
    enforce_password_policy,
    get_current_user,
    get_current_user_allow_password_change,
    hash_password,
    is_legacy_hash,
    mfa_required_for,
    mfa_setup_pending,
    password_policy_errors,
    revoke_user_sessions,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])

GENERIC_LOGIN_ERROR = "Incorrect username or password"
_RATE_WINDOW = timedelta(minutes=5)
_COUNTED_FAILURES = ("AUTH_LOGIN_FAILED", "AUTH_MFA_FAILED")


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _rate_limited(db: Session, ip: str) -> bool:
    """A.8.5: failed sign-ins per source IP in a sliding window. Uses the audit log, so the limit is
    shared by every API process and survives restarts."""
    since = datetime.utcnow() - _RATE_WINDOW
    failures = db.query(AuditLog.id).filter(
        AuditLog.action.in_(_COUNTED_FAILURES),
        AuditLog.ip_address == ip,
        AuditLog.timestamp >= since,
    ).count()
    return failures >= settings.LOGIN_RATE_LIMIT_PER_IP


def _user_payload(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "assigned_site_ids": user.assigned_site_ids,
        "must_change_password": bool(user.must_change_password),
        "mfa_enabled": bool(user.mfa_enabled),
        "mfa_required": mfa_required_for(user),
        "mfa_setup_required": mfa_setup_pending(user),
    }


def _issue_token(user: User) -> str:
    return create_access_token(data={
        "sub": str(user.id),
        "role": user.role,
        "username": user.username,
        "ver": int(user.token_version or 0),
    })


def _session_response(user: User) -> dict:
    return {"access_token": _issue_token(user), "token_type": "bearer", "user": _user_payload(user)}


def _check_not_locked(db: Session, user: User) -> None:
    if user.locked_until and user.locked_until > datetime.utcnow():
        log_audit_event(db, "AUTH_LOGIN_BLOCKED_LOCKED", "User", resource_id=str(user.id),
                        outcome="Failure", details={"locked_until": user.locked_until.isoformat()})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="Account temporarily locked after repeated failed sign-ins. Try again later or contact an administrator.")


def _register_failure(db: Session, user: Optional[User], action: str, resource_id: str, details: dict) -> None:
    """Counts a failed password or MFA attempt toward the account lockout and audits it."""
    if user:
        user.failed_login_attempts = int(user.failed_login_attempts or 0) + 1
        details["failed_attempts"] = user.failed_login_attempts
        if user.failed_login_attempts >= settings.LOGIN_MAX_FAILED_ATTEMPTS:
            user.locked_until = datetime.utcnow() + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
            user.failed_login_attempts = 0
            details["locked_until"] = user.locked_until.isoformat()
            db.commit()
            log_audit_event(db, "AUTH_ACCOUNT_LOCKED", "User", resource_id=str(user.id),
                            outcome="Failure", details=dict(details))
            create_alert(
                db, alert_type="Security: Account Locked", severity="High",
                message=f"Account '{user.username}' locked after {settings.LOGIN_MAX_FAILED_ATTEMPTS} failed sign-in attempts from {current_client_ip()}",
                details=details,
            )
        else:
            db.commit()
    log_audit_event(db, action, "User", resource_id=resource_id[:50], outcome="Failure", details=details)


def _complete_login(db: Session, user: User, password: Optional[str] = None) -> None:
    if password is not None:
        if is_legacy_hash(user.hashed_password):
            user.hashed_password = hash_password(password)
        # Default or otherwise weak passwords must be replaced before the account can be used.
        if password_policy_errors(password, user.username, user.email):
            user.must_change_password = True
    user.failed_login_attempts = 0
    user.locked_until = None
    user.last_login = datetime.utcnow()
    db.commit()


# --------------------------------------------------------------------------- #
# Sign-in
# --------------------------------------------------------------------------- #
@router.post("/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    ip = current_client_ip()
    if _rate_limited(db, ip):
        log_audit_event(db, "AUTH_LOGIN_RATE_LIMITED", "User", resource_id=payload.username[:50],
                        outcome="Failure", details={"ip": ip})
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail="Too many failed sign-in attempts. Wait a few minutes and try again.")

    user = db.query(User).filter(
        (User.username == payload.username) | (User.email == payload.username)
    ).first()
    if user:
        _check_not_locked(db, user)

    if not user or not verify_password(payload.password, user.hashed_password):
        _register_failure(db, user, "AUTH_LOGIN_FAILED", payload.username, {"reason": "Invalid credentials"})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=GENERIC_LOGIN_ERROR)

    if not user.is_active:
        log_audit_event(db, "AUTH_LOGIN_FAILED", "User", resource_id=str(user.id),
                        outcome="Failure", details={"reason": "Account deactivated"})
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="User account is deactivated. Contact administrator.")

    if user.mfa_enabled:
        # Second factor required: the password is checked, but no session is issued yet.
        if is_legacy_hash(user.hashed_password):
            user.hashed_password = hash_password(payload.password)
        if password_policy_errors(payload.password, user.username, user.email):
            user.must_change_password = True
        db.commit()
        log_audit_event(db, "AUTH_PASSWORD_OK_MFA_PENDING", "User", resource_id=str(user.id), actor=user)
        return {"mfa_required": True, "mfa_token": create_mfa_challenge_token(user),
                "expires_in": 300, "username": user.username}

    _complete_login(db, user, payload.password)
    log_audit_event(db, "AUTH_LOGIN_SUCCESS", "User", resource_id=str(user.id), actor=user,
                    details={"must_change_password": bool(user.must_change_password),
                             "mfa_setup_required": mfa_setup_pending(user)})
    return _session_response(user)


class MfaVerifyRequest(BaseModel):
    mfa_token: str
    code: str


@router.post("/mfa/verify")
def verify_mfa(payload: MfaVerifyRequest, db: Session = Depends(get_db)):
    """Second sign-in step: a 6-digit authenticator code, or a single-use recovery code."""
    ip = current_client_ip()
    if _rate_limited(db, ip):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail="Too many failed sign-in attempts. Wait a few minutes and try again.")
    claims = decode_mfa_challenge_token(payload.mfa_token)
    if not claims:
        raise HTTPException(status_code=401, detail="Sign-in step expired. Enter your password again.")
    user = db.query(User).filter(User.id == int(claims["sub"]), User.is_active == True).first()
    if not user or not user.mfa_enabled or int(claims.get("ver", 0)) != int(user.token_version or 0):
        raise HTTPException(status_code=401, detail="Sign-in step expired. Enter your password again.")
    _check_not_locked(db, user)

    code = (payload.code or "").strip()
    secret = mfa_service.decrypt_secret(user.mfa_secret_enc)
    step, outcome = mfa_service.check_code(secret, code, user.mfa_last_used_step)
    if outcome == mfa_service.CODE_REUSED:
        # Correct code, but already used (e.g. the one just used to turn MFA on). Not a guess,
        # so it doesn't count toward lockout.
        raise HTTPException(status_code=401, detail="That code was already used. Wait for the next code in your authenticator app.")
    used_recovery = False
    remaining = None
    if step is None and len(code.replace("-", "")) == 10:
        matched, updated, remaining = mfa_service.consume_recovery_code(user.mfa_recovery_codes, code)
        if matched:
            user.mfa_recovery_codes = updated
            used_recovery = True

    if step is None and not used_recovery:
        _register_failure(db, user, "AUTH_MFA_FAILED", str(user.id), {"reason": "Invalid MFA code"})
        raise HTTPException(status_code=401, detail="Invalid authentication code")

    if step is not None:
        user.mfa_last_used_step = step
    _complete_login(db, user)
    log_audit_event(db, "AUTH_LOGIN_SUCCESS", "User", resource_id=str(user.id), actor=user,
                    details={"mfa": "recovery_code" if used_recovery else "totp",
                             **({"recovery_codes_remaining": remaining} if used_recovery else {})})
    response = _session_response(user)
    if used_recovery:
        response["recovery_codes_remaining"] = remaining
    return response


@router.post("/logout")
def logout(current_user: User = Depends(get_current_user_allow_password_change), db: Session = Depends(get_db)):
    # Server-side session termination: every token issued so far stops working.
    revoke_user_sessions(current_user)
    db.commit()
    log_audit_event(db, "AUTH_LOGOUT", "User", resource_id=str(current_user.id), actor=current_user)
    return {"message": "Session terminated successfully"}


# --------------------------------------------------------------------------- #
# Password
# --------------------------------------------------------------------------- #
class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user_allow_password_change),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        log_audit_event(db, "AUTH_PASSWORD_CHANGE_FAILED", "User", resource_id=str(current_user.id),
                        actor=current_user, outcome="Failure", details={"reason": "Wrong current password"})
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if payload.new_password == payload.current_password:
        raise HTTPException(status_code=400, detail="New password must be different from the current password")
    enforce_password_policy(payload.new_password, current_user.username, current_user.email)

    current_user.hashed_password = hash_password(payload.new_password)
    current_user.must_change_password = False
    current_user.password_changed_at = datetime.utcnow()
    revoke_user_sessions(current_user)  # sign out other sessions
    db.commit()
    log_audit_event(db, "AUTH_PASSWORD_CHANGED", "User", resource_id=str(current_user.id), actor=current_user)
    return _session_response(current_user)


# --------------------------------------------------------------------------- #
# MFA enrolment
# --------------------------------------------------------------------------- #
def _require_password_changed(user: User) -> None:
    if user.must_change_password:
        raise HTTPException(status_code=403, detail="PASSWORD_CHANGE_REQUIRED")


PENDING_SECRET_TTL = timedelta(minutes=10)


@router.post("/mfa/setup")
def mfa_setup(regenerate: bool = False,
              current_user: User = Depends(get_current_user_allow_password_change),
              db: Session = Depends(get_db)):
    """Starts enrolment: returns the secret as a QR code and text. Not active until confirmed.

    Idempotent for 10 minutes: repeated calls (double-mounted screens, refreshes, two tabs)
    return the same secret, so the QR code shown always matches what the server will verify.
    """
    _require_password_changed(current_user)
    if current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="Two-factor authentication is already enabled")
    secret = None
    if not regenerate and current_user.mfa_pending_created_at and \
            datetime.utcnow() - current_user.mfa_pending_created_at < PENDING_SECRET_TTL:
        secret = mfa_service.decrypt_secret(current_user.mfa_pending_secret_enc)
    if not secret:
        secret = mfa_service.new_secret()
        current_user.mfa_pending_secret_enc = mfa_service.encrypt_secret(secret)
        current_user.mfa_pending_created_at = datetime.utcnow()
        db.commit()
    uri = mfa_service.provisioning_uri(current_user.username, secret)
    return {"secret": secret, "otpauth_uri": uri, "qr_svg": mfa_service.qr_svg(uri), "issuer": settings.MFA_ISSUER}


class MfaCodeRequest(BaseModel):
    code: str


@router.post("/mfa/enable")
def mfa_enable(payload: MfaCodeRequest,
               current_user: User = Depends(get_current_user_allow_password_change),
               db: Session = Depends(get_db)):
    """Confirms enrolment with a code from the app; returns single-use recovery codes once."""
    _require_password_changed(current_user)
    secret = mfa_service.decrypt_secret(current_user.mfa_pending_secret_enc)
    if not secret:
        raise HTTPException(status_code=400, detail="Your setup key expired. Reload this page to get a new QR code.")
    step, _ = mfa_service.check_code(secret, payload.code)
    if step is None:
        log_audit_event(db, "AUTH_MFA_ENROL_FAILED", "User", resource_id=str(current_user.id),
                        actor=current_user, outcome="Failure")
        raise HTTPException(status_code=400, detail="That code doesn't match. Make sure you scanned the QR code shown on this page, then enter the current code from the app.")
    codes, hashes = mfa_service.generate_recovery_codes()
    current_user.mfa_secret_enc = current_user.mfa_pending_secret_enc
    current_user.mfa_pending_secret_enc = None
    current_user.mfa_pending_created_at = None
    current_user.mfa_enabled = True
    current_user.mfa_last_used_step = step
    current_user.mfa_recovery_codes = hashes
    db.commit()
    log_audit_event(db, "AUTH_MFA_ENABLED", "User", resource_id=str(current_user.id), actor=current_user)
    return {"message": "Two-factor authentication enabled", "recovery_codes": codes, "user": _user_payload(current_user)}


class MfaDisableRequest(BaseModel):
    password: str
    code: str


@router.post("/mfa/disable")
def mfa_disable(payload: MfaDisableRequest, current_user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    """Optional MFA can be switched off by its owner; roles that require MFA cannot."""
    if mfa_required_for(current_user):
        raise HTTPException(status_code=403, detail="Two-factor authentication is mandatory for your role")
    if not current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="Two-factor authentication is not enabled")
    secret = mfa_service.decrypt_secret(current_user.mfa_secret_enc)
    if not verify_password(payload.password, current_user.hashed_password) or \
            mfa_service.verify_code(secret or "", payload.code, current_user.mfa_last_used_step) is None:
        log_audit_event(db, "AUTH_MFA_DISABLE_FAILED", "User", resource_id=str(current_user.id),
                        actor=current_user, outcome="Failure")
        raise HTTPException(status_code=400, detail="Password or authentication code is incorrect")
    current_user.mfa_enabled = False
    current_user.mfa_secret_enc = None
    current_user.mfa_recovery_codes = None
    current_user.mfa_last_used_step = None
    revoke_user_sessions(current_user)
    db.commit()
    log_audit_event(db, "AUTH_MFA_DISABLED", "User", resource_id=str(current_user.id), actor=current_user)
    return _session_response(current_user)


# --------------------------------------------------------------------------- #
# Session info / media
# --------------------------------------------------------------------------- #
@router.get("/media-token")
def get_media_token(current_user: User = Depends(get_current_user)):
    """Short-lived token appended to stream, frame, snapshot and live-feed URLs (?mt=...)."""
    return create_media_token(current_user)


@router.get("/me")
def get_current_user_profile(current_user: User = Depends(get_current_user_allow_password_change)):
    return {**_user_payload(current_user), "last_login": current_user.last_login}
