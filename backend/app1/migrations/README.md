# Database migrations

The database is updated **automatically every time the API or the camera/AI service starts**
(`app/db_migrations.py`). Deploying new code and restarting the services is all that is needed.

## What happens on start-up

1. A database lock is taken, so two services starting together never migrate at the same time.
2. The models are compared with the live database. New **tables**, **columns** and **indexes** are planned automatically.
3. Files in `versions/` that are not yet recorded in the `schema_migrations` table are added to the plan.
4. **If nothing changed, the service starts immediately.** Otherwise it:
   - takes an encrypted pre-migration backup (`scripts/backup_db.py`; see `MIGRATION_BACKUP`)
   - applies the plan
   - records each versioned migration in `schema_migrations`
   - writes a `SCHEMA_MIGRATION` entry to the audit log
5. If anything fails, the service **does not start**. The error explains why and where the backup is.

## When do I need a versioned migration?

| Change | Needs a file in `versions/`? |
|---|---|
| New model / table | No: created automatically |
| New column (nullable, or with a simple default) | No: added automatically |
| New non-unique index (`index=True`) | No: created automatically |
| Fill or convert data, rename or drop a column, change a type, add a unique index, delete rows | **Yes** |

## Adding one

Create `versions/mNNNN_short_name.py`, numbered one above the highest existing file:

```python
from sqlalchemy import text

VERSION = "0003"
DESCRIPTION = "Explain the change in one line"

def upgrade(conn):
    conn.execute(text("UPDATE parking_tickets SET payment_status = 'Unpaid' WHERE payment_status IS NULL"))
```

Rules:
- **Never edit a migration that has been deployed.** Add a new one. Startup warns if an applied file's checksum changes.
- Write migrations that work on MySQL (production) and, ideally, SQLite (tests).
- `upgrade` runs in a transaction after the automatic table, column and index sync, so new columns already exist.
- Test it first: `python migrate.py --status` shows the plan without changing anything.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `AUTO_MIGRATE` | `1` | `0` = never change the schema on start. The service refuses to start while changes are pending; run `python migrate.py` yourself. |
| `MIGRATION_BACKUP` | `auto` | `auto` = back up before migrating if `mysqldump` is available, otherwise warn and continue. `required` = no backup means no migration. `off` = skip. |
| `MYSQLDUMP_PATH`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_DIR` | | Used by the backup (see `scripts/backup_db.py`) |

## Commands

```powershell
cd "D:\PMS AI V2\backend"
python migrate.py --status   # what would change (read-only)
python migrate.py            # apply now (same as a service start)
```
