# ISO/IEC 27001:2022: application control mapping for PMS AI

**Purpose.** This file records how the PMS AI application (API, camera/AI service, web UI and deployment configuration) implements the technical controls in ISO/IEC 27001:2022 Annex A. It also says where an auditor can find evidence for each control. Use it as an input to the organisation's Statement of Applicability (SoA).

**What this is not.** ISO 27001 certifies an organisation's information security management system (ISMS), not a piece of software. The controls below support certification, but they do not achieve it. Certification also needs the organisational work listed in [Section 3](#3-organisational-requirements-outside-the-codebase).

**Scope:** `backend/app` (API on port 9000, camera/AI service on port 9001), `backend/scripts`, `frontend`, `deploy/nginx`.
**Last verified:** 2026-12-01. 92 automated control checks passed (Section 4), `pip-audit` and `npm audit` found no known vulnerabilities, and an encrypted backup was restored and its row counts checked.

---

## 1. Implemented application controls

| Annex A control | What the application does | Evidence / where to look |
|---|---|---|
| **5.15 Access control** and **8.2 Privileged access rights** | Role-based access control with six roles. Only Super Admin and Administrator can manage users, sync sites, reset passwords or MFA, or unlock accounts. | `ROLE_PERMISSIONS` and `require_role` in `services/auth_service.py`; route dependencies in `routers/*.py` |
| **8.3 Information access restriction** | **Per-site scoping.** Site Manager, Monitoring Operator and Analyst see and act only on their assigned sites. This applies to lists, single records, reports, CSV and custom reports, reconciliation, pricing, the live feed, streams and snapshots. A user with no assigned sites sees no site data. | `get_user_site_ids`, `apply_site_scope` and `ensure_site_access`; UI: *Settings → User & Access Role Management → Sites* |
| **8.3 / 8.12 Protection of video and evidence** | Streams, frames, snapshots and the WebSocket live feed need a signed **media token**: it expires after 15 minutes, carries the user's site scope, and is signed with its own key. Snapshot files are no longer publicly served. Query strings, including media tokens, are removed from both the nginx and the uvicorn access logs. | `routers/media.py`; `_authorized_worker` and `ConnectionManager` in `processing_server.py`; `app/log_filters.py`; the `parkai_noquery` log format in `deploy/nginx/parkai.conf` |
| **8.11 Data masking** and **5.34 Privacy and PII** | Number plates are masked (`AB••••34`) for the Analyst role in ticket and event responses, the CSV export, custom reports and the live feed. Stored values are not changed. | `should_mask_plates` and `mask_plate` in `services/auth_service.py`; `routers/tickets.py`, `events.py`, `reports.py`; `processing_server.py` |
| **5.16 Identity management** and **5.18 Access rights** | Accounts are unique. A role change, site change, deactivation, password change, MFA reset or logout **revokes all of that user's sessions at once**. | `revoke_user_sessions`; `routers/users.py`; `routers/auth.py` |
| **5.17 Authentication information** | Password policy: 12+ characters, upper and lower case, a digit and a symbol, and no part of the username or email. Passwords set by an administrator are temporary. Default or weak passwords force a change before any data is available. | `password_policy_errors`; `/auth/change-password`; `views/ChangePasswordView.jsx` |
| **8.5 Secure authentication** | **TOTP multi-factor authentication**, required for Super Admin and Administrator (configurable) and optional for other roles: <br>• Secrets are encrypted at rest (Fernet). <br>• A code cannot be reused (replay protection). <br>• There are 8 single-use recovery codes, stored hashed. <br>• Admins can reset MFA, and there is an audited console fallback for emergencies. <br><br>Other sign-in protections: <br>• Passwords are hashed with PBKDF2-SHA256 (600,000 iterations). <br>• An account locks after 5 failures for 15 minutes; wrong passwords and wrong MFA codes both count. <br>• Failed sign-ins are rate-limited per IP. The limit is backed by the audit log, so it applies across every API process, and nginx limits `/auth` requests as well. <br>• Sessions expire after 10 hours. | `services/mfa_service.py`; `/auth/mfa/*` in `routers/auth.py`; `/users/{id}/reset-mfa`; `scripts/reset_mfa.py`; `views/MfaViews.jsx` |
| **8.24 Use of cryptography** | <br>• The JWT signing key, internal service key, media key and MFA encryption key come from the environment or are randomly generated; known default and placeholder values are refused. <br>• TLS 1.2/1.3 is configured at the proxy, with HSTS. <br>• Backups are encrypted. | `_load_secret` in `config.py`; `deploy/nginx/parkai.conf`; `scripts/backup_db.py` |
| **8.15 Logging** and **5.28 Collection of evidence** | <br>• An audit trail covers authentication (including MFA), access changes, configuration, tickets, reports, syncs and retention purges. <br>• Each entry records the real client IP. <br>• Records form a **SHA-256 hash chain**, and `GET /audit-logs/verify` detects edits and deletions. <br>• **Every record is also copied off-database** to a rotating JSON-lines file and, optionally, to syslog or a SIEM. | `services/audit_service.py`; settings `AUDIT_LOG_FILE` and `AUDIT_SYSLOG_ADDRESS` |
| **8.16 Monitoring activities** | An account lockout raises a *High* security alert. A failed push of a camera configuration is recorded in the audit log. | `routers/auth.py`; `routers/ai_config.py` |
| **8.13 Information backup** | Encrypted, checksummed backups of the MySQL database are verified after each run and kept for a set period. There is a restore command for test restores into a scratch database, and it refuses to overwrite the live database. | `backend/scripts/backup_db.py` (scheduling command in its docstring) |
| **5.33 Protection of records** and **8.10 Information deletion** | A configurable retention period for snapshot evidence runs a daily, audit-logged purge. It is off until the retention policy sets a period. | `SNAPSHOT_RETENTION_DAYS`; `security.py` |
| **8.9 Configuration management** | <br>• **API:** sends CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy and HSTS headers; docs are switched off in production. <br>• **Frontend:** has a strict production-build CSP with no inline scripts. <br>• **nginx:** sets the same headers, blocks `/docs`, and hides the server version. <br>• **Settings:** all are documented in `parkai.env.example`. | `security.py`; `frontend/vite.config.js`; `deploy/nginx/` |
| **8.20 Networks security** | <br>• CORS is limited to known origins on both services. <br>• The camera/AI control routes need the internal key and are not exposed by the proxy. <br>• Backends bind to 127.0.0.1 behind TLS. <br>• `X-Forwarded-For` is set by the proxy, so clients can't spoof their IP. | `main.py`; `processing_server.py`; `deploy/nginx/parkai.conf` |
| **8.26 / 8.28 Application security and secure coding** | <br>• Input is validated. <br>• Report columns come from an allowlist, and queries are parameterised. <br>• Snapshot paths are protected against traversal. <br>• PMS token sync and PMS site sync no longer overwrite unrelated local records. | `schemas/__init__.py`; `routers/reports.py`; `services/ticket_service.py`; `services/pms_mysql_service.py` |
| **8.8 Technical vulnerabilities** and **8.32 Change management** | <br>• Dependencies are pinned in `backend/requirements.txt` and `frontend/package-lock.json`. <br>• On 2026-12-01, `pip-audit` flagged `cryptography`, `PyJWT` and `PyMySQL`; they were upgraded, and both audits now report 0 known vulnerabilities. <br>• One PyJWT advisory (PYSEC-2026-4146) has no fixed version. It only affects code that reuses an `options` dict with signature checking off, which this code never does. | `backend/requirements.txt` |
| **8.29 Security testing** | Two automated suites (92 checks) try to bypass each control above. | Section 4 |

## 2. Remaining gaps and accepted risks

| Item | Status / recommendation | Annex A |
|---|---|---|
| Session token stored in browser `localStorage` | **Mitigated:** the strict production CSP (no inline or third-party scripts apart from the Tailwind CDN) limits XSS, and tokens can be revoked on the server. Moving to HttpOnly cookies would need CSRF protection and same-site hosting; that is a candidate for a later release. | 8.5 |
| Tailwind loaded from `cdn.tailwindcss.com` | It is the only third-party script the CSP allows. Recommendation: build Tailwind at compile time, then remove the CDN from `script-src`. | 8.26 |
| nginx configuration not yet validated | Run `nginx -t` on the server, then check the TLS setup with SSL Labs. | 8.20 |
| RTSP camera credentials (previously in source code) | **Rotate them on the camera devices**, because they also exist in `PMS_AI_V2.zip`. | 5.17 |
| Backup key custody | The Fernet key must be kept offline, separately from the backups; see `backup_db.py`. | 8.13 |

## 3. Organisational requirements (outside the codebase)

Certification is decided by an accredited auditor and needs, at minimum:

- **Clauses 4–10 (ISMS):**
  - ISMS scope and context
  - information security policy and objectives
  - risk assessment and treatment plan
  - **Statement of Applicability** covering all 93 Annex A controls
  - competence and awareness
  - documented information control
  - internal audit
  - management review
  - corrective actions
- **Organisational, people and physical controls** (Annex A 5, 6 and 7): roles and responsibilities, supplier security (the PMS public-info API and the hosting provider), incident management, business continuity, legal and privacy obligations for CCTV and number-plate data, screening, NDAs, training, and physical security of servers and cameras.
- **Operational procedures that use the features above:**
  - joiner, mover and leaver process
  - quarterly access reviews
  - periodic audit-chain verification
  - a defined retention period
  - scheduled backups plus a monthly restore test
  - secret and key rotation

## 4. Operating the controls

| Task | How |
|---|---|
| Rotate secrets | Set `SECRET_KEY`, `PMS_INTERNAL_SERVICE_TOKEN`, `MEDIA_TOKEN_SECRET` and `MFA_ENCRYPTION_KEY` in both services' environment (or remove them from `backend/data/.service_secrets.json`) and restart. Changing `MFA_ENCRYPTION_KEY` makes every user enrol MFA again. |
| Verify audit integrity | `GET /api/v1/audit-logs/verify` as Super Admin or Auditor. Compare against the external copy in `AUDIT_LOG_FILE` or the SIEM. |
| Lost authenticator | An admin uses *Settings → User & Access Role Management → Reset 2FA*. If the only Super Admin is locked out: `python backend\scripts\reset_mfa.py <username> --reason "..."` on the server (audit-logged). |
| Unlock an account or reset a password | *Settings → User & Access Role Management → Security* column. |
| Backups | `python backend\scripts\backup_db.py`, `... verify <file>`, `... restore <file> --database pms_ai_restore_test`. |
| Production configuration | Copy `backend/parkai.env.example` and `deploy/nginx/parkai.conf`, and fill in the placeholders. |
