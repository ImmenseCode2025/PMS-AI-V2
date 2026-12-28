import hashlib
import json
import os
import hmac
import re
from datetime import datetime, timedelta
from typing import Optional, Dict, Any, List, Set
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models.user import User

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_STR}/auth/login", auto_error=False)

_PBKDF2_ITERATIONS = 600_000
_LEGACY_SALT = "pms_ai_salt_secure_2026"


def hash_password(password: str) -> str:
    """PBKDF2-SHA256 with a random per-user salt: pbkdf2_sha256$<iterations>$<salt>$<hash>."""
    salt = os.urandom(16).hex()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), _PBKDF2_ITERATIONS).hex()
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt}${digest}"


def _legacy_hash(password: str) -> str:
    return hashlib.sha256((_LEGACY_SALT + password).encode("utf-8")).hexdigest()


def is_legacy_hash(hashed_password: str) -> bool:
    return not (hashed_password or "").startswith("pbkdf2_sha256$")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not hashed_password:
        return False
    if is_legacy_hash(hashed_password):
        # Accounts created before PBKDF2; upgraded on the next successful login.
        return hmac.compare_digest(_legacy_hash(plain_password), hashed_password)
    try:
        _, iterations, salt, digest = hashed_password.split("$", 3)
        candidate = hashlib.pbkdf2_hmac(
            "sha256", plain_password.encode("utf-8"), salt.encode("utf-8"), int(iterations)
        ).hex()
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(candidate, digest)

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire, "typ": "access"})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return encoded_jwt

def decode_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        return payload
    except jwt.PyJWTError:
        return None

# RBAC Role Hierarchy & Module Access Definition (PRD Section 2.2)
ROLE_PERMISSIONS: Dict[str, Dict[str, str]] = {
    "Super Admin": {
        "dashboard": "full", "users": "full", "sites": "full", "cameras": "full",
        "ai_config": "full", "monitoring": "full", "tickets": "full", "reports": "full", "audit": "full", "settings": "full"
    },
    "Administrator": {
        "dashboard": "full", "users": "scoped", "sites": "full", "cameras": "full",
        "ai_config": "full", "monitoring": "full", "tickets": "full", "reports": "full", "audit": "scoped", "settings": "scoped"
    },
    "Site Manager": {
        "dashboard": "assigned", "users": "none", "sites": "assigned", "cameras": "assigned",
        "ai_config": "assigned", "monitoring": "assigned", "tickets": "assigned", "reports": "assigned", "audit": "limited", "settings": "none"
    },
    "Monitoring Operator": {
        "dashboard": "monitoring", "users": "none", "sites": "view", "cameras": "view",
        "ai_config": "none", "monitoring": "full", "tickets": "permitted", "reports": "basic", "audit": "none", "settings": "none"
    },
    "Analyst": {
        "dashboard": "analytics", "users": "none", "sites": "view", "cameras": "view",
        "ai_config": "none", "monitoring": "optional", "tickets": "view", "reports": "full", "audit": "view", "settings": "none"
    },
    "Auditor": {
        "dashboard": "view", "users": "none", "sites": "view", "cameras": "view",
        "ai_config": "view", "monitoring": "view", "tickets": "view", "reports": "view", "audit": "full", "settings": "view"
    }
}

PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED"
MFA_SETUP_REQUIRED = "MFA_SETUP_REQUIRED"


def mfa_required_for(user: User) -> bool:
    return user.role in settings.MFA_REQUIRED_ROLES


def mfa_setup_pending(user: User) -> bool:
    return mfa_required_for(user) and not user.mfa_enabled


def get_current_user_allow_password_change(
    token: Optional[str] = Depends(oauth2_scheme), db: Session = Depends(get_db)
) -> User:
    """Authenticated user, even if they still have to change a temporary/default password."""
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication token required")

    payload = decode_token(token)
    if not payload or payload.get("typ", "access") != "access":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    try:
        user_id = int(payload.get("sub"))
    except (ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    user = db.query(User).filter(User.id == user_id, User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or deactivated")
    # A.5.18: tokens issued before logout / password change / role change are revoked.
    if int(payload.get("ver", 0)) != int(user.token_version or 0):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been revoked; sign in again")
    return user


def get_current_user(user: User = Depends(get_current_user_allow_password_change)) -> User:
    if user.must_change_password:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PASSWORD_CHANGE_REQUIRED)
    if mfa_setup_pending(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=MFA_SETUP_REQUIRED)
    return user


MFA_CHALLENGE_MINUTES = 5


def create_mfa_challenge_token(user: User) -> str:
    """Proves the password step succeeded; exchanged for an access token with a TOTP code."""
    payload = {
        "sub": str(user.id),
        "typ": "mfa",
        "ver": int(user.token_version or 0),
        "exp": datetime.utcnow() + timedelta(minutes=MFA_CHALLENGE_MINUTES),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_mfa_challenge_token(token: str) -> Optional[dict]:
    payload = decode_token(token)
    return payload if payload and payload.get("typ") == "mfa" else None


def require_role(allowed_roles: List[str]):
    def role_checker(current_user: User = Depends(get_current_user)):
        if current_user.role not in allowed_roles and current_user.role != "Super Admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Requires one of roles: {', '.join(allowed_roles)}"
            )
        return current_user
    return role_checker


# --------------------------------------------------------------------------- #
# A.5.17 / A.8.5 - password policy
# --------------------------------------------------------------------------- #
def password_policy_errors(password: str, username: str = "", email: str = "") -> List[str]:
    errors = []
    if len(password or "") < settings.PASSWORD_MIN_LENGTH:
        errors.append(f"at least {settings.PASSWORD_MIN_LENGTH} characters")
    if not re.search(r"[a-z]", password or ""):
        errors.append("a lowercase letter")
    if not re.search(r"[A-Z]", password or ""):
        errors.append("an uppercase letter")
    if not re.search(r"\d", password or ""):
        errors.append("a digit")
    if not re.search(r"[^A-Za-z0-9]", password or ""):
        errors.append("a symbol")
    lowered = (password or "").lower()
    for ident in (username, (email or "").split("@")[0]):
        if ident and len(ident) >= 3 and ident.lower() in lowered:
            errors.append("no part of the username or email")
            break
    return errors


def enforce_password_policy(password: str, username: str = "", email: str = "") -> None:
    errors = password_policy_errors(password, username, email)
    if errors:
        raise HTTPException(status_code=400, detail="Password must contain " + ", ".join(errors) + ".")


def revoke_user_sessions(user: User) -> None:
    """Invalidates every token issued to the user (caller commits)."""
    user.token_version = int(user.token_version or 0) + 1


# --------------------------------------------------------------------------- #
# A.5.15 / A.8.3 - per-site access restriction
# --------------------------------------------------------------------------- #
# Roles that only see the sites listed in User.assigned_site_ids. Other roles are organisation-wide.
SITE_SCOPED_ROLES = {"Site Manager", "Monitoring Operator", "Analyst"}


def get_user_site_ids(user: User) -> Optional[Set[int]]:
    """None = all sites; otherwise the set of site ids the user may access (possibly empty)."""
    if user.role not in SITE_SCOPED_ROLES:
        return None
    try:
        raw = json.loads(user.assigned_site_ids or "[]")
        return {int(x) for x in raw}
    except (TypeError, ValueError):
        return set()


def get_site_scope(current_user: User = Depends(get_current_user)) -> Optional[Set[int]]:
    return get_user_site_ids(current_user)


def can_access_site(user: User, site_id: Optional[int]) -> bool:
    scope = get_user_site_ids(user)
    return scope is None or (site_id is not None and int(site_id) in scope)


def ensure_site_access(user: User, site_id: Optional[int]) -> None:
    if not can_access_site(user, site_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to this site")


def apply_site_scope(query, column, user: User):
    """Restricts a SQLAlchemy query to the user's sites (no-op for organisation-wide roles)."""
    scope = get_user_site_ids(user)
    if scope is None:
        return query
    return query.filter(column.in_(scope or [-1]))


# --------------------------------------------------------------------------- #
# A.8.3 / A.8.12 - signed media tokens for streams, frames, snapshots and the live feed
# --------------------------------------------------------------------------- #
def create_media_token(user: User) -> Dict[str, Any]:
    expire = datetime.utcnow() + timedelta(minutes=settings.MEDIA_TOKEN_EXPIRE_MINUTES)
    scope = get_user_site_ids(user)
    payload = {
        "sub": str(user.id),
        "typ": "media",
        "sites": None if scope is None else sorted(scope),
        "mp": should_mask_plates(user),  # live feed must mask plates for this viewer
        "exp": expire,
    }
    return {
        "media_token": jwt.encode(payload, settings.MEDIA_TOKEN_SECRET, algorithm=settings.ALGORITHM),
        "expires_in": settings.MEDIA_TOKEN_EXPIRE_MINUTES * 60,
    }


def decode_media_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.MEDIA_TOKEN_SECRET, algorithms=[settings.ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("typ") == "media" else None


def media_token_allows_site(payload: dict, site_id: Optional[int]) -> bool:
    sites = payload.get("sites")
    return sites is None or (site_id is not None and int(site_id) in set(sites))


# --------------------------------------------------------------------------- #
# A.8.11 / A.5.34 - data masking of vehicle registration numbers (personal data)
# --------------------------------------------------------------------------- #
# Roles whose work does not need full number plates see them masked.
PLATE_MASKED_ROLES = {"Analyst"}


def should_mask_plates(user) -> bool:
    return getattr(user, "role", None) in PLATE_MASKED_ROLES


def mask_plate(value):
    """Keeps the first and last two characters: 'ABC-1234' -> 'AB••••34'.
    Values of 4 characters or fewer are fully masked. None/empty pass through."""
    if not value:
        return value
    text = str(value)
    if len(text) <= 4:
        return "•" * len(text)
    return text[:2] + "•" * (len(text) - 4) + text[-2:]
