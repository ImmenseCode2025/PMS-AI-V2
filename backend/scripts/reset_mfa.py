"""Break-glass: reset two-factor authentication for one account from the server console.

Use only when no other administrator can reset it in the UI (e.g. the sole Super Admin lost their
phone and recovery codes). Requires shell access to the server; the action is audit-logged.

    cd "D:\\PMS AI V2\\backend"
    python scripts\\reset_mfa.py <username> --reason "ticket #123: lost phone"
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.database import SessionLocal  # noqa: E402
from app.models.user import User  # noqa: E402
from app.services.audit_service import log_audit_event  # noqa: E402
from app.services.auth_service import revoke_user_sessions  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("username")
    parser.add_argument("--reason", required=True, help="Why the reset is needed (recorded in the audit log)")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.username == args.username).first()
        if not user:
            print(f"No user named {args.username!r}")
            return 1
        user.mfa_enabled = False
        user.mfa_secret_enc = None
        user.mfa_pending_secret_enc = None
        user.mfa_recovery_codes = None
        user.mfa_last_used_step = None
        user.failed_login_attempts = 0
        user.locked_until = None
        revoke_user_sessions(user)
        db.commit()
        log_audit_event(db, "USER_MFA_RESET_CONSOLE", "User", resource_id=str(user.id),
                        details={"username": user.username, "reason": args.reason,
                                 "os_user": os.getenv("USERNAME") or os.getenv("USER")},
                        ip_address="console")
        print(f"Two-factor authentication reset for {user.username}. They will enrol again at next sign-in.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
