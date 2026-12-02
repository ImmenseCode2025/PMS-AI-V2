"""Encrypted MySQL backups for PMS AI (ISO 27001 Annex A.8.13 - information backup).

Usage (run from anywhere; the script puts backend/ on sys.path itself):

    python backend/scripts/backup_db.py [backup]
    python backend/scripts/backup_db.py verify  <file.sql.gz.enc>
    python backend/scripts/backup_db.py restore <file.sql.gz.enc> --database pms_ai_restore_test [--force]

backup   mysqldump (--single-transaction --routines --triggers) of MYSQL_APP_DATABASE,
         gzip, Fernet-encrypt, write <BACKUP_DIR>/pms_ai_<UTC timestamp>.sql.gz.enc plus a
         .sha256 file, then delete backups older than BACKUP_RETENTION_DAYS.
verify   check the .sha256, decrypt, gunzip and confirm the content is a mysqldump.
restore  verify, then pipe the dump into the `mysql` client. Intended for restore TESTS
         into a scratch database; refuses the live MYSQL_APP_DATABASE unless --force.

Environment
    MYSQL_APP_HOST/PORT/USER/PASSWORD/DATABASE  read through app.config (same as the API)
    MYSQLDUMP_PATH / MYSQL_PATH   client binaries (else PATH, else C:\\xampp\\mysql\\bin)
    BACKUP_ENCRYPTION_KEY         Fernet key (generate one with:
                                    python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
                                  If unset, a key is derived from a random secret persisted in
                                  backend/data/.service_secrets.json (same machine as the backups!).
    BACKUP_DIR                    default backend/data/backups
    BACKUP_RETENTION_DAYS         default 30

KEY CUSTODY: store a copy of the encryption key OFFLINE / in a password manager, separately
from the backups. Without it the backups cannot be decrypted; with it next to the backups
the encryption protects nothing.

The password is passed to mysqldump/mysql via the MYSQL_PWD environment variable, never on
the command line. The DB user needs SELECT, SHOW VIEW, TRIGGER, LOCK TABLES and (for
--routines) SELECT on mysql.proc (MariaDB) / SHOW_ROUTINE (MySQL 8).

Every run also appends its log to <BACKUP_DIR>/backup_db.log. Exit code is non-zero on any
failure, so Task Scheduler / monitoring can alert on it.

Schedule daily at 02:30 with Windows Task Scheduler (elevated prompt; adjust the python and
project paths; set BACKUP_ENCRYPTION_KEY / MYSQL_APP_* as machine environment variables first,
e.g. `setx /M BACKUP_ENCRYPTION_KEY <key>`, because the task runs as SYSTEM):

    schtasks /Create /TN "PMS AI\\DB Backup" /SC DAILY /ST 02:30 /RU SYSTEM /RL HIGHEST /F /TR "\\"C:\\Python311\\python.exe\\" \\"D:\\PMS AI V2\\backend\\scripts\\backup_db.py\\" backup"

and run a restore test regularly (e.g. monthly) into a scratch database:

    python backend/scripts/backup_db.py restore <latest .sql.gz.enc> --database pms_ai_restore_test
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cryptography.fernet import Fernet, InvalidToken  # noqa: E402

from app.config import _load_secret, settings  # noqa: E402

XAMPP_BIN = Path(r"C:\xampp\mysql\bin")
FILE_PREFIX = "pms_ai_"
FILE_SUFFIX = ".sql.gz.enc"
NAME_RE = re.compile(r"^pms_ai_(\d{8}T\d{6}Z)\.sql\.gz\.enc$")
DB_NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")
CHUNK = 1024 * 1024

_log_file: Path | None = None


class BackupError(Exception):
    pass


def log(msg: str) -> None:
    line = f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} {msg}"
    print(line, flush=True)
    if _log_file is not None:
        try:
            with open(_log_file, "a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        except OSError:
            pass


# --------------------------------------------------------------------------- helpers

def backup_dir() -> Path:
    return Path(os.getenv("BACKUP_DIR") or (BACKEND_DIR / "data" / "backups")).resolve()


def find_binary(env_name: str, exe: str) -> str:
    explicit = os.getenv(env_name, "").strip()
    if explicit:
        if not Path(explicit).is_file():
            raise BackupError(f"{env_name}={explicit} does not exist")
        return explicit
    found = shutil.which(exe)
    if found:
        return found
    xampp = XAMPP_BIN / f"{exe}.exe"
    if xampp.is_file():
        return str(xampp)
    raise BackupError(f"'{exe}' not found (set {env_name}, add it to PATH, or install XAMPP)")


def fernet() -> Fernet:
    env_key = os.getenv("BACKUP_ENCRYPTION_KEY", "").strip()
    if env_key:
        try:
            return Fernet(env_key.encode())
        except (ValueError, TypeError) as exc:
            raise BackupError("BACKUP_ENCRYPTION_KEY is not a valid Fernet key") from exc
    # Fallback: random secret persisted in data/.service_secrets.json; _load_secret returns a
    # urlsafe token, so derive a Fernet key from it deterministically.
    secret = _load_secret("BACKUP_ENCRYPTION_KEY")
    log("WARNING: BACKUP_ENCRYPTION_KEY not set; using a key derived from "
        "backend/data/.service_secrets.json on THIS machine. Copy that secret offline.")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest()))


def key_custody_warning() -> None:
    log("NOTICE: keep the backup encryption key OFFLINE (password manager / sealed copy), "
        "separate from the backups - without it these backups are unrecoverable.")


def mysql_env() -> dict:
    env = os.environ.copy()
    env["MYSQL_PWD"] = settings.MYSQL_APP_PASSWORD or ""
    return env


def conn_args() -> list[str]:
    return [
        f"--host={settings.MYSQL_APP_HOST}",
        f"--port={settings.MYSQL_APP_PORT}",
        f"--user={settings.MYSQL_APP_USER}",
        "--default-character-set=utf8mb4",
    ]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()


def _drain(stream, sink: list) -> None:
    sink.append(stream.read())


# --------------------------------------------------------------------------- backup

def cmd_backup() -> None:
    out_dir = backup_dir()
    out_dir.mkdir(parents=True, exist_ok=True)
    key_custody_warning()
    f = fernet()
    dump = find_binary("MYSQLDUMP_PATH", "mysqldump")
    db = settings.MYSQL_APP_DATABASE
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = out_dir / f"{FILE_PREFIX}{stamp}{FILE_SUFFIX}"
    log(f"Backing up database '{db}' on {settings.MYSQL_APP_HOST}:{settings.MYSQL_APP_PORT} -> {target}")

    cmd = [dump, *conn_args(), "--single-transaction", "--routines", "--triggers",
           "--hex-blob", "--no-tablespaces", db]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=mysql_env())
    err: list = []
    t = threading.Thread(target=_drain, args=(proc.stderr, err), daemon=True)
    t.start()

    # Compress in memory: no plaintext dump ever touches the disk. (Fernet is not a
    # streaming cipher, so the compressed dump is held in RAM; fine for this DB size.)
    raw_bytes = 0
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=6) as gz:
        for chunk in iter(lambda: proc.stdout.read(CHUNK), b""):
            raw_bytes += len(chunk)
            gz.write(chunk)
    rc = proc.wait()
    t.join()
    stderr = (err[0] if err else b"").decode(errors="replace").strip()
    if rc != 0:
        raise BackupError(f"mysqldump failed (exit {rc}): {stderr}")
    if stderr:
        log(f"mysqldump stderr: {stderr}")
    if raw_bytes == 0:
        raise BackupError("mysqldump produced no output")

    token = f.encrypt(buf.getvalue())
    del buf
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_bytes(token)
    os.replace(tmp, target)
    digest = sha256_file(target)
    (target.parent / (target.name + ".sha256")).write_text(f"{digest}  {target.name}\n", encoding="ascii")
    log(f"Backup written: {target.name} ({raw_bytes} bytes dump -> {target.stat().st_size} bytes encrypted), sha256 {digest}")

    # Self-check before pruning anything old.
    verify_file(target, f)
    apply_retention(out_dir, keep=target)


def apply_retention(out_dir: Path, keep: Path) -> None:
    try:
        days = int(os.getenv("BACKUP_RETENTION_DAYS", "30"))
    except ValueError:
        raise BackupError("BACKUP_RETENTION_DAYS must be an integer")
    if days <= 0:
        log("Retention disabled (BACKUP_RETENTION_DAYS <= 0)")
        return
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    removed = 0
    for path in out_dir.iterdir():
        m = NAME_RE.match(path.name)
        if not m or path.resolve() == keep.resolve():
            continue
        created = datetime.strptime(m.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        if created < cutoff:
            for victim in (path, path.with_name(path.name + ".sha256")):
                if victim.exists():
                    victim.unlink()
            removed += 1
            log(f"Retention: deleted {path.name} (older than {days} days)")
    log(f"Retention: {removed} old backup(s) removed")


# --------------------------------------------------------------------------- verify

def check_checksum(path: Path) -> None:
    sum_file = path.with_name(path.name + ".sha256")
    if not sum_file.is_file():
        raise BackupError(f"checksum file missing: {sum_file.name}")
    expected = sum_file.read_text(encoding="ascii").split()[0].lower()
    actual = sha256_file(path)
    if actual != expected:
        raise BackupError(f"checksum MISMATCH for {path.name}: expected {expected}, got {actual}")
    log(f"Checksum OK ({actual})")


def decrypt_to_gzip(path: Path, f: Fernet) -> bytes:
    try:
        return f.decrypt(path.read_bytes())
    except InvalidToken as exc:
        raise BackupError(f"decryption failed for {path.name} (wrong key or corrupted file)") from exc


def iter_sql(compressed: bytes):
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(compressed), mode="rb") as gz:
            for chunk in iter(lambda: gz.read(CHUNK), b""):
                yield chunk
    except (OSError, EOFError) as exc:
        raise BackupError(f"gunzip failed: {exc}") from exc


def verify_file(path: Path, f: Fernet | None = None) -> None:
    path = Path(path).resolve()
    if not path.is_file():
        raise BackupError(f"no such file: {path}")
    log(f"Verifying {path}")
    check_checksum(path)
    compressed = decrypt_to_gzip(path, f or fernet())
    log("Decryption OK")
    head = b""
    tail = b""
    size = 0
    creates = 0
    carry = b""
    for chunk in iter_sql(compressed):
        if len(head) < 4096:
            head += chunk[: 4096 - len(head)]
        size += len(chunk)
        # carry (11 bytes) is shorter than the needle, so no match is counted twice.
        data = carry + chunk
        creates += data.count(b"CREATE TABLE")
        carry = data[-11:]
        tail = (tail + chunk)[-512:]
    head_txt = head.decode(errors="replace")
    is_dump_header = "-- MySQL dump" in head_txt or "-- MariaDB dump" in head_txt
    if not (is_dump_header or creates):
        raise BackupError("decrypted content does not look like a mysqldump")
    complete = b"-- Dump completed" in tail
    log(f"Content OK: {size} bytes SQL, {creates} CREATE TABLE statement(s), "
        f"header={'yes' if is_dump_header else 'no'}, dump-completed marker={'yes' if complete else 'NO'}")
    if not complete:
        log("WARNING: '-- Dump completed' marker missing - dump may be truncated")


# --------------------------------------------------------------------------- restore

def cmd_restore(path: Path, database: str, force: bool) -> None:
    if not DB_NAME_RE.match(database):
        raise BackupError(f"invalid database name: {database!r}")
    if database.lower() == settings.MYSQL_APP_DATABASE.lower() and not force:
        raise BackupError(f"refusing to restore into the LIVE database '{database}' without --force "
                          f"(restore into a scratch database such as pms_ai_restore_test instead)")
    f = fernet()
    verify_file(path, f)
    mysql = find_binary("MYSQL_PATH", "mysql")
    log(f"Restoring {Path(path).name} into database '{database}'"
        + (" (FORCED into live database)" if force else ""))
    create = subprocess.run([mysql, *conn_args(), "-e",
                             f"CREATE DATABASE IF NOT EXISTS `{database}` CHARACTER SET utf8mb4"],
                            capture_output=True, env=mysql_env())
    if create.returncode != 0:
        raise BackupError(f"could not create database '{database}': {create.stderr.decode(errors='replace').strip()}")

    compressed = decrypt_to_gzip(Path(path), f)
    proc = subprocess.Popen([mysql, *conn_args(), database], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=mysql_env())
    out: list = []
    err: list = []
    threads = [threading.Thread(target=_drain, args=(proc.stdout, out), daemon=True),
               threading.Thread(target=_drain, args=(proc.stderr, err), daemon=True)]
    for t in threads:
        t.start()
    try:
        for chunk in iter_sql(compressed):
            proc.stdin.write(chunk)
        proc.stdin.close()
    except BrokenPipeError:
        pass
    rc = proc.wait()
    for t in threads:
        t.join()
    if rc != 0:
        raise BackupError(f"mysql restore failed (exit {rc}): {(err[0] if err else b'').decode(errors='replace').strip()}")
    log(f"Restore into '{database}' completed")


# --------------------------------------------------------------------------- main

def main(argv: list[str] | None = None) -> int:
    global _log_file
    parser = argparse.ArgumentParser(description="Encrypted PMS AI database backups")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("backup", help="create an encrypted backup (default)")
    p_verify = sub.add_parser("verify", help="verify a backup file")
    p_verify.add_argument("file", type=Path)
    p_restore = sub.add_parser("restore", help="restore a backup into a (scratch) database")
    p_restore.add_argument("file", type=Path)
    p_restore.add_argument("--database", required=True)
    p_restore.add_argument("--force", action="store_true",
                           help="allow restoring into the live MYSQL_APP_DATABASE")
    args = parser.parse_args(argv)
    command = args.command or "backup"

    try:
        out_dir = backup_dir()
        out_dir.mkdir(parents=True, exist_ok=True)
        _log_file = out_dir / "backup_db.log"
        if command == "backup":
            cmd_backup()
        elif command == "verify":
            verify_file(args.file)
        elif command == "restore":
            cmd_restore(args.file, args.database, args.force)
        log(f"{command}: SUCCESS")
        return 0
    except BackupError as exc:
        log(f"ERROR: {exc}")
    except Exception as exc:  # noqa: BLE001 - any failure must give a non-zero exit
        log(f"ERROR: unexpected {type(exc).__name__}: {exc}")
    log(f"{command}: FAILED")
    return 1


if __name__ == "__main__":
    sys.exit(main())
