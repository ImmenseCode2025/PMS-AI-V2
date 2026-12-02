"""Copy the app's SQLite data into its configured XAMPP MySQL database."""

from pathlib import Path

from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import URL

from app.config import settings
from app.database import Base
import app.models  # Register all model tables on Base.metadata.

SQLITE_PATH = Path(__file__).resolve().parent / "pms_ai.db"
BATCH_SIZE = 1000


def main():
    if not SQLITE_PATH.exists():
        raise SystemExit(f"SQLite source database not found: {SQLITE_PATH}")

    database_name = settings.MYSQL_APP_DATABASE
    if not database_name.replace("_", "").isalnum():
        raise SystemExit("MYSQL_APP_DATABASE may contain only letters, numbers, and underscores")

    admin_url = URL.create(
        "mysql+pymysql",
        username=settings.MYSQL_APP_USER,
        password=settings.MYSQL_APP_PASSWORD,
        host=settings.MYSQL_APP_HOST,
        port=settings.MYSQL_APP_PORT,
        database="mysql",
        query={"charset": "utf8mb4"},
    )
    admin_engine = create_engine(admin_url, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(
            f"CREATE DATABASE IF NOT EXISTS {database_name} "
            "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
        ))
    admin_engine.dispose()

    target_engine = create_engine(settings.DATABASE_URL, pool_pre_ping=True)
    source_engine = create_engine(f"sqlite:///{SQLITE_PATH.as_posix()}")

    try:
        Base.metadata.create_all(bind=target_engine)
        target_tables = set(inspect(target_engine).get_table_names())
        populated = []
        with target_engine.connect() as connection:
            for table in Base.metadata.sorted_tables:
                if table.name in target_tables:
                    count = connection.execute(select(text("COUNT(*)")).select_from(table)).scalar_one()
                    if count:
                        populated.append((table.name, count))
        if populated:
            details = ", ".join(f"{name}={count}" for name, count in populated)
            raise SystemExit(
                "Target database already contains application data; migration stopped to avoid overwriting it: "
                + details
            )

        copied = {}
        with source_engine.connect() as source, target_engine.begin() as target:
            for table in Base.metadata.sorted_tables:
                result = source.execute(select(table))
                total = 0
                while batch := result.mappings().fetchmany(BATCH_SIZE):
                    target.execute(table.insert(), [dict(row) for row in batch])
                    total += len(batch)
                copied[table.name] = total

        with target_engine.connect() as connection:
            for table in Base.metadata.sorted_tables:
                actual = connection.execute(select(text("COUNT(*)")).select_from(table)).scalar_one()
                if actual != copied[table.name]:
                    raise RuntimeError(
                        f"Verification failed for {table.name}: copied {copied[table.name]}, found {actual}"
                    )

        print(f"Migrated {len(copied)} tables from {SQLITE_PATH.name} into MySQL database '{database_name}':")
        for name, count in copied.items():
            print(f"  {name}: {count}")
    finally:
        source_engine.dispose()
        target_engine.dispose()


if __name__ == "__main__":
    main()
