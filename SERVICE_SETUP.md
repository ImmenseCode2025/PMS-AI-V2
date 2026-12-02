# Running the app as separate services

The application now runs as three independently managed services:

| Service | Default address | Responsibility |
| --- | --- | --- |
| Web UI | `http://127.0.0.1:5173` | React interface served by Vite |
| API | `http://127.0.0.1:9000` | Login, database-backed pages, reports, tickets, and configuration |
| Camera + AI | `http://127.0.0.1:9001` | Camera workers, video streams, AI inference, and transient ticket refresh signals |

Run each service in its own terminal:

```powershell
cd "D:\PMS AI V2\backend"
python run_server.py
```

```powershell
cd "D:\PMS AI V2\backend"
python run_camera_ai_server.py
```

```powershell
cd "D:\PMS AI V2\frontend"
npm run dev
```

## XAMPP MySQL

Start the MySQL module in the XAMPP Control Panel. The app stores its data in a separate `pms_ai` database; the existing PMS integration database remains `pms`.

The SQLite data was migrated with:

```powershell
cd "D:\PMS AI V2\backend"
python migrate_sqlite_to_mysql.py
```

The script preserves IDs, copies all app tables in foreign-key order, verifies row counts, and refuses to copy into a non-empty target. Keep `backend/pms_ai.db` as a backup until the MySQL-backed app has been confirmed.

XAMPP defaults to MySQL user `root` with no password. If your local account differs, set `MYSQL_APP_USER` and `MYSQL_APP_PASSWORD` in the environment before starting both backend services. The app database name can be changed with `MYSQL_APP_DATABASE` (default `pms_ai`).

The API starts without auto-reload, which is the right setting for the server. For local development, set `API_RELOAD=1` before `python run_server.py` to restart the API automatically when code changes.

Start the API before the camera/AI service. Both backend processes share the configured database. For a non-local deployment, set `VITE_API_BASE` to the API origin, `CAMERA_AI_SERVICE_URL` to the camera/AI service address for the API, and `VITE_CAMERA_AI_BASE` to the browser-reachable camera/AI address. Set the same private `PMS_INTERNAL_SERVICE_TOKEN` in both backend processes and keep the camera/AI control routes on a trusted network.

## Deploying an update (database updates itself)

1. Stop both backend services.
2. Copy the new code over the old (keep `backend/data/` — it holds secrets, backups and audit files).
3. Optional preview, read-only: `cd backend` then `python migrate.py --status`.
4. Start the API and the camera/AI service (any order).

On start, each service checks the database and applies any pending changes automatically:
new tables, columns, indexes and numbered migrations in `backend/app/migrations/versions/`.
A database lock prevents both services migrating at once, an encrypted backup is taken first
(`MIGRATION_BACKUP`), and every change is recorded in the `schema_migrations` table and the audit
log. If a change fails, the service does not start and the log says why and where the backup is.

Writing a migration for data changes is described in `backend/app/migrations/README.md`.
