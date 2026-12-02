"""Baseline: marks the point where versioned migrations started.

Every table and column that existed at this point (including the security, MFA, audit-chain and
site-pricing changes) is created by the automatic model sync, so there is nothing to run here.
"""
VERSION = "0001"
DESCRIPTION = "Baseline - versioned migrations start here"


def upgrade(conn):
    pass
