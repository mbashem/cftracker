# CFTracker Google Sheets sync

The VPS worker maintains the latest synced application data in a private Google spreadsheet. It syncs every six hours by default or every four hours when selected during deployment. Deletions propagate to the sheet. Keep the existing PostgreSQL archives for point-in-time recovery.

The worker reads the four application tables in a single read-only PostgreSQL snapshot. SQLite stores the destination, sheet IDs, stable row positions, last confirmed hashes, and any unconfirmed write batch under `/var/lib/cftracker-sheets-sync`. A steady-state run sends only changed rows and makes zero Sheets API calls if the database is unchanged. Cleared slots are reused within the same tab. All four tabs are managed by the worker. Give readers viewer access and avoid editing, sorting, inserting, or deleting rows in those tabs.

SQLite tracks occupied rows and reusable row numbers separately. The worker upgrades an existing row map locally on first use. A worker that supports only row-map version 1 requires a fresh map rebuilt from Sheets before it can resume. Finish any pending writes with the current worker before downgrading.

## Initial configuration

1. Enable the Google Sheets API in a Google Cloud project. Create a service account and a JSON key. Create a private spreadsheet and share it with the service account's email address as an editor. The worker creates the four application tabs. Google account data, emails, practice notes, and other user data will be copied into this spreadsheet.
2. Using the existing PostgreSQL administrator, create a dedicated login with a strong password through your protected PostgreSQL session. Grant only the following database privileges to that role.

   ```sql
   CREATE ROLE cftracker_sheets_sync LOGIN;
   \password cftracker_sheets_sync
   GRANT CONNECT ON DATABASE cftracker TO cftracker_sheets_sync;
   GRANT USAGE ON SCHEMA public TO cftracker_sheets_sync;
   GRANT SELECT ON public.users, public.lists, public.list_items, public.user_problem_ratings
       TO cftracker_sheets_sync;
   ```

3. On the VPS, place the service-account JSON at `/etc/cftracker/sheets-sync-google.json`. Create `/etc/cftracker/sheets-sync.env` with the following settings. Both files must be owned by root with mode `600`. Single-quote the password in the Compose env file to preserve literal dollar signs.

   ```dotenv
   PGHOST=postgres
   PGPORT=5432
   PGDATABASE=cftracker
   PGUSER=cftracker_sheets_sync
   PGPASSWORD='replace-with-database-password'
   SHEETS_SYNC_SPREADSHEET_ID=replace-with-spreadsheet-id
   ```

The worker uses the `cftracker_database` Docker network and its own outbound network. The spreadsheet ID is the part of the Google Sheets URL between `/d/` and the next slash. Keep credentials and local SQLite state private. An unconfirmed batch in SQLite may include row contents.

## Run once locally

With `psql` on `PATH`, set the PostgreSQL `PG*` connection variables and the
`SHEETS_SYNC_SPREADSHEET_ID`, `SHEETS_SYNC_CREDENTIALS`, and `SHEETS_SYNC_STATE_DIR`
variables. Use absolute paths for the JSON key and the existing state directory.
You can put shell `export` statements in `backend/.sheets-sync/env.sh`. Git ignores
this directory, and the Make target loads the file when present. For a direct
Python invocation, source the file in your shell first.
Run from the repository root.

```sh
make -C backend sheets-sync
```

## Install or upgrade

For routine updates, run the one-command updater from the repository root on
your Mac. Use the same SSH alias or `USER@HOST` as the main backend updater.

```sh
bash backend/deploy/vps/update-sheets-sync.sh SSH_TARGET
```

The updater packages the local working copy of the worker, uploads it over SSH,
and invokes the VPS installer. Review local worker changes before running it.
It requires SSH key access and noninteractive `sudo`, and it keeps the installed
interval by default. Pass `4` or `6` after `SSH_TARGET` to set a different
interval. The installer uses the existing VPS credentials and SQLite state,
runs a production sync and read-back verification, and lists the timer.

Before switching releases, the installer checks PostgreSQL and Sheets and tests
SQLite migration on an in-memory copy. It selects the new release before the
first live sync. If that sync or its verification fails, the new release stays
selected to match any changes already made to the shared map or Sheets. An
existing timer resumes with that release. Inspect the reported failure before
retrying. The key and SQLite directory are mounted at runtime and stay outside
the worker image.

For a manual install or upgrade, use the commands below.

Copy `deploy-sheets-sync.sh` and the neighboring `sheets-sync/` directory to the VPS or use a checkout there. Run this on the VPS.

```sh
sudo bash backend/deploy/vps/deploy-sheets-sync.sh 6
```

Pass `4` for four-hour scheduling. The installer builds the independent worker image, runs a sync and a read-back verification, then enables the persistent timer. The timer fires on fixed UTC hours and runs once after downtime if a scheduled event was missed. Re-running the installer preserves the SQLite state and credentials. The installer uses Docker Compose and systemd and needs access to the base image and Alpine package repository.

Check the timer and the last scheduled result.

```sh
systemctl list-timers cftracker-sheets-sync.timer
sudo journalctl -u cftracker-sheets-sync.service -n 30 --no-pager
```

Run immediately with `sudo systemctl start cftracker-sheets-sync.service`. A run reports inserted, updated, and removed row counts plus the completion timestamp in the journal.

## Recover the local map

If SQLite state is missing or row positions have been changed manually, stop the timer and wait for the service to finish before recovery. If the worker reports a pending batch with an uncertain outcome, let it replay before making any manual spreadsheet edits. If rows were already moved while a batch was pending, preserve the SQLite file and inspect the sheet and pending batch before running the worker again.

If Google rejects a newly queued batch with HTTP 400, 413, or 422 on its first attempt, the worker logs the tab, row count, and status and stops that run. The next run plans the remaining updates from the latest PostgreSQL snapshot and the last confirmed row map. If an earlier attempt may have reached Sheets, the worker keeps the pending batch and retries the same writes before sending new changes.

From a root shell on the VPS, run the following using the active release. Recovery validates headers and unique keys and saves the observed row positions. Follow with a normal run to reconcile the sheet with PostgreSQL, then verify it and restart the timer.

```sh
systemctl stop cftracker-sheets-sync.timer
cd /opt/cftracker-sheets-sync/current
docker compose --env-file release.env run --rm -T worker rebuild-map
docker compose --env-file release.env run --rm -T worker run
docker compose --env-file release.env run --rm -T worker verify
systemctl start cftracker-sheets-sync.timer
```

All PostgreSQL values are exported as text. The marker `\N` represents SQL NULL. Text starting with a backslash receives one extra leading backslash, so a literal `\N` remains distinguishable. A blank cell in an occupied row represents empty text. Timestamp-with-time-zone columns use UTC. A sync publishes bounded batches, so readers may briefly see a mix of old and new data across batches. A schema change affecting exported fields requires updating the worker's column definitions and planning the sheet format transition.
