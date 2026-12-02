"""Automatic database migrations, run on every start of the API and the camera/AI service.

What happens on start-up (ISO 27001 A.8.32 change management):
  1. Take a database-wide lock (MySQL GET_LOCK) so concurrent processes never migrate together.
  2. Build a plan: missing tables, missing columns, missing indexes (from the SQLAlchemy models)
     and versioned migrations in app/migrations/versions that are not yet recorded.
  3. Nothing to do  -> start immediately.
     Something to do -> take a pre-migration backup (MIGRATION_BACKUP), apply the plan, record
     each versioned migration in `schema_migrations` and write a SCHEMA_MIGRATION audit event.
  4. Any failure stops the service from starting, so new code never runs on a half-updated schema.

Adding a model column or table needs no extra work. For data changes, renames, type changes or
anything else, add a numbered file to app/migrations/versions (see the README there).

CLI:  python migrate.py            apply now
      python migrate.py --status   show what would change, without changing anything
"""
import contextlib
import hashlib
import importlib.util
import json
import logging
import os
import shutil
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional

from sqlalchemy import Column, DateTime, Integer, MetaData, String, Table, inspect, select, text
from sqlalchemy.engine import Connection, Engine

from .config import BASE_DIR, DATA_DIR, settings
from .database import Base, engine as default_engine

logger = logging.getLogger("db_migrations")

LOCK_NAME = "pms_ai_schema_migration"
LOCK_TIMEOUT_SEC = 600
VERSIONS_DIR = Path(__file__).resolve().parent / "migrations" / "versions"

# Bookkeeping table, kept outside Base so it is never part of the model diff.
_meta = MetaData()
schema_migrations = Table(
    "schema_migrations", _meta,
    Column("version", String(20), primary_key=True),
    Column("description", String(255), nullable=False),
    Column("checksum", String(64), nullable=False),
    Column("applied_at", DateTime, nullable=False),
    Column("duration_ms", Integer, nullable=False),
    Column("applied_by", String(50), nullable=False),
)


class MigrationError(RuntimeError):
    pass


@dataclass
class VersionedMigration:
    version: str
    description: str
    checksum: str
    upgrade: Callable[[Connection], None]
    path: Path


@dataclass
class Plan:
    new_tables: List[str] = field(default_factory=list)
    new_columns: List[str] = field(default_factory=list)     # "table.column"
    new_indexes: List[str] = field(default_factory=list)     # "table.index_name"
    pending: List[VersionedMigration] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    @property
    def empty(self) -> bool:
        return not (self.new_tables or self.new_columns or self.new_indexes or self.pending)

    def summary(self) -> Dict[str, list]:
        return {
            "new_tables": self.new_tables,
            "new_columns": self.new_columns,
            "new_indexes": self.new_indexes,
            "migrations": [f"{m.version} {m.description}" for m in self.pending],
        }


# --------------------------------------------------------------------------- #
# Discovery
# --------------------------------------------------------------------------- #
def discover_migrations() -> List[VersionedMigration]:
    found: Dict[str, VersionedMigration] = {}
    for path in sorted(VERSIONS_DIR.glob("m[0-9][0-9][0-9][0-9]_*.py")):
        spec = importlib.util.spec_from_file_location(f"pms_migration_{path.stem}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        version = str(getattr(module, "VERSION", "")).strip()
        upgrade = getattr(module, "upgrade", None)
        if not version or not callable(upgrade):
            raise MigrationError(f"{path.name} must define VERSION and upgrade(conn)")
        if version in found:
            raise MigrationError(f"Duplicate migration version {version}: {found[version].path.name} and {path.name}")
        found[version] = VersionedMigration(
            version=version,
            description=str(getattr(module, "DESCRIPTION", path.stem))[:255],
            checksum=hashlib.sha256(path.read_bytes()).hexdigest(),
            upgrade=upgrade,
            path=path,
        )
    return [found[v] for v in sorted(found)]


def _applied(conn: Connection) -> Dict[str, str]:
    if not inspect(conn).has_table("schema_migrations"):
        return {}
    rows = conn.execute(select(schema_migrations.c.version, schema_migrations.c.checksum)).all()
    return {version: checksum for version, checksum in rows}


# --------------------------------------------------------------------------- #
# Planning
# --------------------------------------------------------------------------- #
def build_plan(conn: Connection) -> Plan:
    import app.models  # noqa: F401  (register every model on Base.metadata)

    plan = Plan()
    inspector = inspect(conn)
    existing_tables = set(inspector.get_table_names())

    for table in Base.metadata.sorted_tables:
        if table.name not in existing_tables:
            plan.new_tables.append(table.name)
            continue
        existing_cols = {c["name"] for c in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name not in existing_cols:
                plan.new_columns.append(f"{table.name}.{column.name}")
        existing_idx = {i["name"] for i in inspector.get_indexes(table.name)}
        existing_idx |= {u["name"] for u in inspector.get_unique_constraints(table.name)}
        for index in table.indexes:
            if index.name in existing_idx:
                continue
            if index.unique:
                plan.warnings.append(
                    f"Unique index {table.name}.{index.name} is not created automatically "
                    "(existing rows may violate it); add a versioned migration that cleans data first."
                )
                continue
            plan.new_indexes.append(f"{table.name}.{index.name}")

    applied = _applied(conn)
    for migration in discover_migrations():
        if migration.version not in applied:
            plan.pending.append(migration)
        elif applied[migration.version] != migration.checksum:
            plan.warnings.append(
                f"Migration {migration.version} was edited after it was applied; "
                "changes to applied migrations are not re-run. Add a new migration instead."
            )
    return plan


# --------------------------------------------------------------------------- #
# Applying
# --------------------------------------------------------------------------- #
def _column_ddl(conn: Connection, table, column) -> str:
    dialect = conn.dialect
    quote = dialect.identifier_preparer.quote
    col_type = column.type.compile(dialect=dialect)
    default_sql = ""
    default = getattr(column.default, "arg", None) if column.default is not None else None
    if default is not None and not callable(default):
        if isinstance(default, bool):
            default_sql = f" DEFAULT {1 if default else 0}"
        elif isinstance(default, (int, float)):
            default_sql = f" DEFAULT {default}"
        elif isinstance(default, str):
            escaped = default.replace("'", "''")
            default_sql = f" DEFAULT '{escaped}'"
    nullable = column.nullable or not default_sql
    if not column.nullable and not default_sql:
        logger.warning("Column %s.%s is NOT NULL without a default; adding it as NULL-able so existing rows stay valid.",
                       table.name, column.name)
    return (f"ALTER TABLE {quote(table.name)} ADD COLUMN {quote(column.name)} "
            f"{col_type} {'NULL' if nullable else 'NOT NULL'}{default_sql}")


def _apply_structure(plan: Plan, eng: Engine) -> None:
    tables = {t.name: t for t in Base.metadata.sorted_tables}
    if plan.new_tables:
        Base.metadata.create_all(bind=eng, tables=[tables[name] for name in plan.new_tables], checkfirst=True)
        logger.info("Created tables: %s", ", ".join(plan.new_tables))
    for item in plan.new_columns:
        table_name, column_name = item.split(".", 1)
        table = tables[table_name]
        with eng.begin() as conn:
            conn.execute(text(_column_ddl(conn, table, table.c[column_name])))
        logger.info("Added column %s", item)
    for item in plan.new_indexes:
        table_name, index_name = item.split(".", 1)
        index = next(i for i in tables[table_name].indexes if i.name == index_name)
        index.create(bind=eng, checkfirst=True)
        logger.info("Created index %s", item)


def _apply_versioned(plan: Plan, eng: Engine, applied_by: str) -> None:
    _meta.create_all(bind=eng, checkfirst=True)
    for migration in plan.pending:
        started = time.monotonic()
        logger.info("Applying migration %s: %s", migration.version, migration.description)
        with eng.begin() as conn:
            migration.upgrade(conn)
            conn.execute(schema_migrations.insert().values(
                version=migration.version,
                description=migration.description,
                checksum=migration.checksum,
                applied_at=datetime.utcnow().replace(microsecond=0),
                duration_ms=int((time.monotonic() - started) * 1000),
                applied_by=applied_by[:50],
            ))


# --------------------------------------------------------------------------- #
# Backup & lock
# --------------------------------------------------------------------------- #
def _pre_migration_backup(eng: Engine) -> Optional[str]:
    """MIGRATION_BACKUP: auto (default) | required | off."""
    mode = settings.MIGRATION_BACKUP
    if mode == "off":
        logger.warning("Pre-migration backup disabled (MIGRATION_BACKUP=off).")
        return None

    if eng.dialect.name == "sqlite":
        db_path = eng.url.database
        if not db_path or db_path == ":memory:" or not os.path.exists(db_path):
            return None
        target_dir = DATA_DIR / "backups"
        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / f"pre-migration-{datetime.utcnow():%Y%m%dT%H%M%SZ}.sqlite"
        shutil.copy2(db_path, target)
        logger.info("Pre-migration backup written: %s", target)
        return str(target)

    script = BASE_DIR / "scripts" / "backup_db.py"
    try:
        spec = importlib.util.spec_from_file_location("pms_backup_db", script)
        backup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(backup)
        backup.cmd_backup()  # encrypted, checksummed and verified
        return "encrypted backup in " + str(backup.backup_dir())
    except Exception as exc:
        missing_tool = isinstance(exc, FileNotFoundError) or "not found" in str(exc).lower()
        if mode == "auto" and missing_tool:
            logger.warning("No pre-migration backup: mysqldump is not available (%s). "
                           "Set MYSQLDUMP_PATH or MIGRATION_BACKUP=required to enforce backups.", exc)
            return None
        raise MigrationError(
            f"Pre-migration backup failed, so the database was NOT changed: {exc}. "
            "Fix the backup (MYSQLDUMP_PATH, BACKUP_ENCRYPTION_KEY, disk space) or, if you have another "
            "backup, start once with MIGRATION_BACKUP=off."
        ) from exc


@contextlib.contextmanager
def _migration_lock(eng: Engine):
    if eng.dialect.name != "mysql":
        yield
        return
    with eng.connect() as lock_conn:
        got = lock_conn.execute(text("SELECT GET_LOCK(:n, :t)"), {"n": LOCK_NAME, "t": LOCK_TIMEOUT_SEC}).scalar()
        if got != 1:
            raise MigrationError(f"Could not obtain the migration lock within {LOCK_TIMEOUT_SEC}s "
                                 "(another process is migrating or stuck).")
        try:
            yield
        finally:
            lock_conn.execute(text("SELECT RELEASE_LOCK(:n)"), {"n": LOCK_NAME})


# --------------------------------------------------------------------------- #
# Entry points
# --------------------------------------------------------------------------- #
def status(eng: Optional[Engine] = None) -> Plan:
    eng = eng or default_engine
    with eng.connect() as conn:
        return build_plan(conn)


def run_migrations(applied_by: str = "api", eng: Optional[Engine] = None) -> Plan:
    """Brings the database up to date. Raises MigrationError (service must not start) on failure."""
    eng = eng or default_engine
    if not settings.AUTO_MIGRATE:
        plan = status(eng)
        if not plan.empty:
            raise MigrationError(
                "Database schema is out of date and AUTO_MIGRATE=0. Run `python migrate.py` first. "
                f"Pending: {json.dumps(plan.summary())}"
            )
        return plan

    with _migration_lock(eng):
        with eng.connect() as conn:
            plan = build_plan(conn)  # re-plan under the lock: another process may have just migrated
        for warning in plan.warnings:
            logger.warning(warning)
        if plan.empty:
            logger.info("Database schema is up to date.")
            return plan

        logger.info("Database changes to apply: %s", json.dumps(plan.summary()))
        backup_ref = _pre_migration_backup(eng)
        started = time.monotonic()
        try:
            _apply_structure(plan, eng)
            _apply_versioned(plan, eng, applied_by)
        except Exception as exc:
            logger.exception("Database migration failed")
            raise MigrationError(
                f"Database migration failed: {exc}. The service will not start. "
                + (f"Restore from {backup_ref} if needed." if backup_ref else "")
            ) from exc

        duration_ms = int((time.monotonic() - started) * 1000)
        logger.info("Database migrated in %d ms.", duration_ms)
        _audit(eng, plan, applied_by, backup_ref, duration_ms)
        return plan


def _audit(eng: Engine, plan: Plan, applied_by: str, backup_ref: Optional[str], duration_ms: int) -> None:
    try:
        from sqlalchemy.orm import Session
        from .services.audit_service import log_audit_event

        db = Session(bind=eng)
        try:
            log_audit_event(db, "SCHEMA_MIGRATION", "Database", resource_id=applied_by,
                            details={**plan.summary(), "backup": backup_ref, "duration_ms": duration_ms},
                            ip_address="system")
        finally:
            db.close()
    except Exception as exc:  # never block start-up on the audit record
        logger.warning("Could not audit the schema migration: %s", exc)
