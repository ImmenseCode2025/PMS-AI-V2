"""Backfill NULLs in security columns added to existing user rows.

Databases whose columns were added before defaults were applied (or by hand) may hold NULL in
counters and flags; the application expects 0/False. Safe to run on any database (idempotent).
"""
from sqlalchemy import text

VERSION = "0002"
DESCRIPTION = "Backfill default values for user security columns"

DEFAULTS = {
    "failed_login_attempts": 0,
    "token_version": 0,
    "must_change_password": 0,
    "mfa_enabled": 0,
}


def upgrade(conn):
    for column, value in DEFAULTS.items():
        conn.execute(text(f"UPDATE users SET {column} = :v WHERE {column} IS NULL"), {"v": value})
