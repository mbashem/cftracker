#!/usr/bin/env python3
import argparse
import contextlib
import fcntl
import logging
import os
from pathlib import Path
import re
import sqlite3
import subprocess

from google_sheets import GoogleSheets
from postgres_snapshot import read_snapshot
from sync_engine import SheetsClient, SheetsSync

def check_release(row_map_path: Path, sheets: SheetsClient, spreadsheet_id: str) -> None:
    # Exercise migration on a temporary copy so a failed candidate leaves the active map readable.
    with contextlib.closing(sqlite3.connect(":memory:")) as trial_row_map:
        if row_map_path.exists():
            row_map_uri = row_map_path.resolve().as_uri() + "?mode=ro"
            with contextlib.closing(sqlite3.connect(row_map_uri, uri=True)) as active_row_map:
                active_row_map.backup(trial_row_map)
        SheetsSync(trial_row_map, sheets, spreadsheet_id)

    read_snapshot()
    sheets.tabs()
    logging.info("Release preflight passed. PostgreSQL, Sheets, and row-map migration are ready.")

def main() -> int:
    parser = argparse.ArgumentParser(description="Sync CFTracker application data to Google Sheets")
    parser.add_argument("command", choices=("run", "rebuild-map", "verify", "check-release"))
    args = parser.parse_args()

    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    required_settings = (
        "SHEETS_SYNC_STATE_DIR", "SHEETS_SYNC_SPREADSHEET_ID", "SHEETS_SYNC_CREDENTIALS",
    )
    missing_settings = [name for name in required_settings if not os.environ.get(name)]
    if missing_settings:
        logging.error("Set the required environment variables: %s", ", ".join(missing_settings))
        return 1

    # This directory holds the SQLite row map, unconfirmed writes, and the worker lock.
    row_map_directory = Path(os.environ["SHEETS_SYNC_STATE_DIR"])
    spreadsheet_id = os.environ["SHEETS_SYNC_SPREADSHEET_ID"]
    service_account_key_path = Path(os.environ["SHEETS_SYNC_CREDENTIALS"])
    if not re.fullmatch(r"[A-Za-z0-9_-]+", spreadsheet_id):
        logging.error("Invalid SHEETS_SYNC_SPREADSHEET_ID")
        return 1

    try:
        row_map_path = row_map_directory / "sync.sqlite3"
        sheets = GoogleSheets(spreadsheet_id, service_account_key_path)
        if args.command == "check-release":
            # The SQLite backup is consistent on its own, so preflight can run alongside a scheduled sync.
            check_release(row_map_path, sheets, spreadsheet_id)
            return 0

        # Hold row addresses stable while syncing, rebuilding, or verifying the live map.
        with (row_map_directory / "sync.lock").open("a") as worker_lock:
            try:
                fcntl.flock(worker_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RuntimeError("Another Sheets sync command is running") from None

            with contextlib.closing(sqlite3.connect(row_map_path)) as row_map_db:
                sync = SheetsSync(row_map_db, sheets, spreadsheet_id)

                if args.command == "run":
                    logging.info("Starting Google Sheets sync. Reading the PostgreSQL snapshot.")
                    counts = sync.run(read_snapshot())
                    logging.info("Sync complete. Inserted %d, updated %d, removed %d.",
                                 counts.inserted, counts.updated, counts.removed)
                elif args.command == "rebuild-map":
                    # Recover a lost map or repair row positions after a manual move.
                    # Read all four tabs and validate headers and unique keys before
                    # replacing the SQLite map of keys, row numbers, and value hashes.
                    sync.rebuild_row_map()
                    logging.info("Sheet row map rebuilt.")
                else:
                    # Verify tab IDs, occupied rows, keys, and value hashes against the
                    # SQLite map without changing sheet cells or saved row assignments.
                    # Require an initialized map and let a normal sync finish any
                    # unconfirmed batch first, since it may already be visible in Sheets.
                    if not row_map_db.execute("SELECT 1 FROM target").fetchone():
                        raise RuntimeError("Run the initial sync before verifying")
                    if row_map_db.execute("SELECT 1 FROM pending").fetchone():
                        raise RuntimeError("A batch is pending. Run the sync before verifying.")
                    sync.verify()
                    logging.info("Sheet contents match the local map.")
    except RuntimeError as error:
        logging.error("%s", error)
        return 1
    except (KeyError, OSError, ValueError, sqlite3.Error, subprocess.TimeoutExpired) as error:
        logging.error("Sync failed (%s). Check credentials, connectivity, and the local row map.", type(error).__name__)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
