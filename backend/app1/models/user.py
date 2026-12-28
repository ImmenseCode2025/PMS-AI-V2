from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text
from datetime import datetime
from ..database import Base

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(100), unique=True, index=True, nullable=False)
    email = Column(String(150), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(150), nullable=False)
    role = Column(String(50), default="Monitoring Operator", nullable=False) 
    # Roles: Super Admin, Administrator, Site Manager, Monitoring Operator, Analyst, Auditor
    is_active = Column(Boolean, default=True)
    assigned_site_ids = Column(Text, default="[]") # JSON list of site IDs for scoped access
    last_login = Column(DateTime, nullable=True)

    # ISO 27001 A.5.17 / A.8.5 - authentication controls
    failed_login_attempts = Column(Integer, default=0)
    locked_until = Column(DateTime, nullable=True)
    must_change_password = Column(Boolean, default=False)
    password_changed_at = Column(DateTime, nullable=True)
    # Incremented on logout, password change, role change or deactivation: revokes issued tokens.
    token_version = Column(Integer, default=0)

    # A.8.5 multi-factor authentication (TOTP). Secrets are encrypted; recovery codes are hashed.
    mfa_enabled = Column(Boolean, default=False)
    mfa_secret_enc = Column(Text, nullable=True)
    mfa_pending_secret_enc = Column(Text, nullable=True)
    mfa_pending_created_at = Column(DateTime, nullable=True)
    mfa_recovery_codes = Column(Text, nullable=True)
    mfa_last_used_step = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
