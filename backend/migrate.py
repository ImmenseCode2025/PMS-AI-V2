"""Database migration command (the services also run this automatically on start).

    python migrate.py            apply pending changes now
    python migrate.py --status   show pending changes and history, change nothing
"""
import argparse
import json
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # works from any folder

from app.db_migrations import MigrationError, run_migrations, status


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--status", action="store_true", help="show the plan without changing anything")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    try:
        if args.status:
            plan = status()
            for warning in plan.warnings:
                print("WARNING:", warning)
            if plan.empty:
                print("Database schema is up to date.")
            else:
                print("Pending database changes:")
                print(json.dumps(plan.summary(), indent=2))
            return 0
        run_migrations(applied_by="cli")
        print("Database is up to date.")
        return 0
    except MigrationError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
