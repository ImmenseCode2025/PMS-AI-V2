"""TOTP multi-factor authentication (RFC 6238) - ISO 27001 A.8.5.

Secrets are encrypted at rest (Fernet, key from MFA_ENCRYPTION_KEY). Recovery codes are stored as
SHA-256 hashes and are single use. Codes are accepted within +/-1 time step and never twice.
"""
import base64
import hashlib
import hmac
import io
import json
import logging
import secrets
import struct
import time
from typing import List, Optional, Tuple
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken

from ..config import settings

STEP_SECONDS = 30
DIGITS = 6
RECOVERY_CODE_COUNT = 8


def _fernet() -> Fernet:
    key = base64.urlsafe_b64encode(hashlib.sha256(settings.MFA_ENCRYPTION_KEY.encode("utf-8")).digest())
    return Fernet(key)


def encrypt_secret(secret: str) -> str:
    return _fernet().encrypt(secret.encode("utf-8")).decode("ascii")


def decrypt_secret(token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError):
        return None


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _totp_at(secret: str, step: int) -> str:
    padded = secret.upper() + "=" * (-len(secret) % 8)
    key = base64.b32decode(padded)
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** DIGITS)
    return str(code).zfill(DIGITS)


def current_code(secret: str, at: Optional[float] = None) -> str:
    return _totp_at(secret, int((at or time.time()) // STEP_SECONDS))


# Accept codes up to 60 s old and 30 s ahead: tolerates phone clock drift and typing time.
PAST_STEPS = 2
FUTURE_STEPS = 1

CODE_OK = "ok"
CODE_INVALID = "invalid"
CODE_REUSED = "reused"


def check_code(secret: str, code: str, last_used_step: Optional[int] = None) -> Tuple[Optional[int], str]:
    """Returns (matched step, CODE_OK) or (None, CODE_INVALID / CODE_REUSED).

    A code whose time step was already consumed is refused (replay protection); the caller
    can then tell the user to wait for the next code instead of reporting a wrong code.
    """
    code = (code or "").strip().replace(" ", "")
    if not secret or not (code.isdigit() and len(code) == DIGITS):
        return None, CODE_INVALID
    now_step = int(time.time() // STEP_SECONDS)
    for step in range(now_step - PAST_STEPS, now_step + FUTURE_STEPS + 1):
        if hmac.compare_digest(_totp_at(secret, step), code):
            if last_used_step is not None and step <= last_used_step:
                return None, CODE_REUSED
            return step, CODE_OK
    return None, CODE_INVALID


def verify_code(secret: str, code: str, last_used_step: Optional[int] = None) -> Optional[int]:
    """Returns the matched time step, or None (invalid or already used)."""
    return check_code(secret, code, last_used_step)[0]


def provisioning_uri(username: str, secret: str) -> str:
    issuer = settings.MFA_ISSUER
    # Label is "Issuer:account" with a literal colon (Key URI format); each part is percent-encoded.
    label = f"{quote(issuer, safe='')}:{quote(username, safe='')}"
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer, safe='')}&algorithm=SHA1&digits={DIGITS}&period={STEP_SECONDS}"


def qr_svg(data: str) -> Optional[str]:
    try:
        import qrcode
        import qrcode.image.svg
    except ImportError:
        logging.getLogger(__name__).warning(
            "MFA QR code not generated: the 'qrcode' package is not installed (pip install -r requirements.txt)")
        return None
    img = qrcode.make(data, image_factory=qrcode.image.svg.SvgPathImage, box_size=8, border=4)  # 4-module quiet zone per QR spec
    buf = io.BytesIO()
    img.save(buf)
    return buf.getvalue().decode("utf-8")


def _hash_recovery(code: str) -> str:
    return hashlib.sha256(code.strip().lower().replace("-", "").encode("utf-8")).hexdigest()


def generate_recovery_codes() -> Tuple[List[str], str]:
    """Returns (plain codes to show once, JSON of hashes to store)."""
    codes = []
    for _ in range(RECOVERY_CODE_COUNT):
        raw = secrets.token_hex(5)  # 10 hex chars
        codes.append(f"{raw[:5]}-{raw[5:]}")
    return codes, json.dumps([_hash_recovery(c) for c in codes])


def consume_recovery_code(stored_json: Optional[str], code: str) -> Tuple[bool, Optional[str], int]:
    """Returns (matched, updated JSON, remaining count)."""
    try:
        hashes = json.loads(stored_json or "[]")
    except ValueError:
        hashes = []
    candidate = _hash_recovery(code or "")
    for i, h in enumerate(hashes):
        if hmac.compare_digest(h, candidate):
            remaining = hashes[:i] + hashes[i + 1:]
            return True, json.dumps(remaining), len(remaining)
    return False, stored_json, len(hashes)
