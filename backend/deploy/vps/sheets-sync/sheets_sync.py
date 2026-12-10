#!/usr/bin/env python3
import argparse
import base64
import contextlib
import fcntl
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

TABLES = {
    "users": ("id github_id github_username email avatar_url cf_handle "
              "cf_verified_handle admin created_at updated_at", 1),
    "lists": ("id user_id name created_at updated_at item_count", 1),
    "list_items": ("list_id problem_id position created_at updated_at status help_used "
                   "solved_on time_spent notes difficulty", 2),
    "user_problem_ratings": ("user_id problem_id rating", 2),
}
BATCH_BYTES = 1_500_000
SCOPE = "https://www.googleapis.com/auth/spreadsheets"
TOKEN_URL = "https://oauth2.googleapis.com/token"

def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

def encode(value):
    if value is None:
        return r"\N"
    if value.startswith("\\"):
        return "\\" + value
    return value

def identity(row, key_columns):
    return packed(row[:key_columns])

def digest(row):
    return hashlib.sha256(packed(row).encode()).hexdigest()

def read_snapshot():
    queries = []
    for table, (headers, key_columns) in TABLES.items():
        columns = headers.split()
        fields = ", ".join(f"{column}::text" for column in columns)
        order = ", ".join(columns[:key_columns])
        queries.append(
            f"SELECT json_build_object('table', '{table}', 'row', "
            f"json_build_array({fields})) FROM public.{table} ORDER BY {order};"
        )
    sql = "\n".join([
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;",
        "SET LOCAL TIME ZONE 'UTC';",
        "SET LOCAL DateStyle TO 'ISO, YMD';",
        *queries,
        "COMMIT;",
    ])
    result = subprocess.run(
        ["psql", "--no-psqlrc", "--no-password", "--quiet", "--tuples-only",
         "--no-align", "--set=ON_ERROR_STOP=1"],
        input=sql, text=True, encoding="utf-8", capture_output=True, timeout=300,
    )
    if result.returncode:
        raise RuntimeError("PostgreSQL snapshot failed. Check connection, grants, and schema.")
    snapshot = {table: {} for table in TABLES}
    for line in result.stdout.split("\n"):
        if not line:
            continue
        record = json.loads(line)
        table = record["table"]
        row = [encode(value) for value in record["row"]]
        key = identity(row, TABLES[table][1])
        if key in snapshot[table]:
            raise RuntimeError(f"{table}: duplicate PostgreSQL key")
        snapshot[table][key] = row
    return snapshot

class GoogleSheets:
    def __init__(self, spreadsheet, credentials):
        self.base = f"https://sheets.googleapis.com/v4/spreadsheets/{quote(spreadsheet, safe='')}"
        self.credentials = credentials
        self.token = None
        self.expires = 0

    def access_token(self):
        if time.monotonic() < self.expires:
            return self.token
        account = json.loads(self.credentials.read_text())
        now = int(time.time())
        claims = {"iss": account["client_email"], "scope": SCOPE, "aud": TOKEN_URL,
                  "iat": now, "exp": now + 3600}
        def segment(value):
            return base64.urlsafe_b64encode(value).rstrip(b"=")
        message = segment(b'{"alg":"RS256","typ":"JWT"}') + b"." + segment(packed(claims).encode())
        # Keep the signing key in an anonymous temporary file on the container's tmpfs.
        with tempfile.TemporaryFile() as key:
            key.write(account["private_key"].encode())
            key.seek(0)
            fd = key.fileno()
            signature = subprocess.run(
                ["openssl", "dgst", "-sha256", "-sign", f"/dev/fd/{fd}"],
                input=message, capture_output=True, pass_fds=(fd,), timeout=10,
            )
            if signature.returncode:
                raise RuntimeError("Google service account signing failed")
        assertion = message + b"." + segment(signature.stdout)
        form = urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                          "assertion": assertion}).encode()
        token = self.request(TOKEN_URL, form, {"Content-Type": "application/x-www-form-urlencoded"})
        self.token = token["access_token"]
        self.expires = time.monotonic() + int(token["expires_in"]) - 60
        return self.token

    @staticmethod
    def request(url, data=None, headers=None, retry=False):
        for attempt in range(5):
            try:
                with urlopen(Request(url, data=data, headers=headers or {}), timeout=200) as response:
                    return json.load(response)
            except HTTPError as error:
                status = error.code
                error.close()
                if not retry or status not in (429, 500, 502, 503, 504) or attempt == 4:
                    raise RuntimeError(f"Google API returned HTTP {status}") from None
                time.sleep(2 ** attempt)

    def api(self, suffix, payload=None, retry=True):
        headers = {"Authorization": f"Bearer {self.access_token()}"}
        data = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            data = packed(payload).encode()
        return self.request(self.base + suffix, data, headers, retry)

    def tabs(self):
        fields = urlencode({"fields": "sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))"})
        return {tab["properties"]["title"]: tab["properties"]
                for tab in self.api("?" + fields).get("sheets", [])}

    def values(self, table):
        return self.api(f"/values/{table}?valueRenderOption=UNFORMATTED_VALUE").get("values", [])

    def write(self, requests, retry=True):
        self.api(":batchUpdate", {"requests": requests}, retry=retry)

def update_cells(tab_id, row_number, values):
    return {"updateCells": {
        "start": {"sheetId": tab_id, "rowIndex": row_number - 1, "columnIndex": 0},
        "rows": [{"values": [
            {"userEnteredValue": {"stringValue": value}} if value else {}
            for value in values
        ]}],
        "fields": "userEnteredValue",
    }}

def resize(tab_id, rows, columns=None):
    grid = {"rowCount": rows}
    fields = "gridProperties.rowCount"
    if columns is not None:
        grid["columnCount"] = columns
        fields += ",gridProperties.columnCount"
    return {"updateSheetProperties": {
        "properties": {"sheetId": tab_id, "gridProperties": grid},
        "fields": fields,
    }}

def sheet_slots(rows, table):
    headers, key_columns = TABLES[table]
    columns = headers.split()
    if not rows or rows[0] != columns:
        raise RuntimeError(f"{table}: expected the configured header")
    slots = {}
    keys = set()
    for number, values in enumerate(rows[1:], start=2):
        if len(values) > len(columns) or any(not isinstance(value, str) for value in values):
            raise RuntimeError(f"{table}: unexpected sheet value or column")
        values = values + [""] * (len(columns) - len(values))
        if not any(values):
            slots[number] = (None, None)
            continue
        if not all(values[:key_columns]):
            raise RuntimeError(f"{table}: missing primary key on row {number}")
        key = identity(values, key_columns)
        if key in keys:
            raise RuntimeError(f"{table}: duplicate key on row {number}")
        keys.add(key)
        slots[number] = (key, digest(values))
    return slots

class Sync:
    def __init__(self, db, sheets, destination):
        self.db = db
        self.sheets = sheets
        self.destination = destination
        db.executescript("""
            PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS target (id TEXT PRIMARY KEY, format INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS tabs (name TEXT PRIMARY KEY, sheet_id INTEGER, capacity INTEGER);
            CREATE TABLE IF NOT EXISTS slots (
                tab TEXT NOT NULL, row_number INTEGER NOT NULL, key TEXT, hash TEXT,
                PRIMARY KEY(tab, row_number), UNIQUE(tab, key)
            );
            CREATE TABLE IF NOT EXISTS pending (id INTEGER PRIMARY KEY CHECK(id = 1), batch TEXT NOT NULL);
        """)
        target = db.execute("SELECT id, format FROM target").fetchone()
        if target and target != (destination, 1):
            raise RuntimeError("SQLite state belongs to a different spreadsheet or format")

    def prepare(self, rebuild=False):
        if self.db.execute("SELECT 1 FROM pending").fetchone():
            raise RuntimeError("A batch is pending. Run the sync to recover it before rebuilding.")
        tabs = self.sheets.tabs()
        # Check existing tabs before creating or initializing any of them.
        rows = {table: self.sheets.values(table) if table in tabs else [] for table in TABLES}
        if not rebuild and any(len(values) > 1 for values in rows.values()):
            raise RuntimeError("Managed tabs contain data. Run rebuild-map before resuming writes.")
        if rebuild and any(not values for values in rows.values()):
            raise RuntimeError("A managed tab or its header is missing")
        for table, values in rows.items():
            if values:
                sheet_slots(values, table)
        for table, (headers, _) in TABLES.items():
            columns = headers.split()
            if table not in tabs:
                self.sheets.write([{"addSheet": {"properties": {
                    "title": table, "gridProperties": {"rowCount": 2, "columnCount": len(columns)},
                }}}], retry=False)
                tabs = self.sheets.tabs()
            if not rows[table]:
                tab = tabs[table]
                grid = tab["gridProperties"]
                requests = []
                if grid["columnCount"] < len(columns):
                    requests.append(resize(tab["sheetId"], grid["rowCount"], len(columns)))
                requests.append(update_cells(tab["sheetId"], 1, columns))
                self.sheets.write(requests)
        with self.db:
            self.db.execute("DELETE FROM slots")
            self.db.execute("DELETE FROM tabs")
            self.db.execute("INSERT OR IGNORE INTO target VALUES (?, 1)", (self.destination,))
            for table in TABLES:
                tab = tabs[table]
                self.db.execute("INSERT INTO tabs VALUES (?, ?, ?)",
                                (table, tab["sheetId"], tab["gridProperties"]["rowCount"]))
                for number, (key, row_hash) in sheet_slots(rows[table], table).items() if rows[table] else ():
                    self.db.execute("INSERT INTO slots VALUES (?, ?, ?, ?)", (table, number, key, row_hash))

    def stored_slots(self, table):
        return {number: (key, row_hash) for number, key, row_hash in self.db.execute(
            "SELECT row_number, key, hash FROM slots WHERE tab = ? ORDER BY row_number", (table,)
        )}

    def verify(self):
        tabs = self.sheets.tabs()
        for table, tab_id in self.db.execute("SELECT name, sheet_id FROM tabs"):
            if tabs.get(table, {}).get("sheetId") != tab_id:
                raise RuntimeError(f"{table}: sheet ID does not match local state")
            observed = {number: slot for number, slot in sheet_slots(
                self.sheets.values(table), table).items() if slot[0] is not None}
            expected = {number: slot for number, slot in self.stored_slots(table).items() if slot[0] is not None}
            if observed != expected:
                raise RuntimeError(f"{table}: sheet data does not match local state")

    def finish_pending(self):
        pending = self.db.execute("SELECT batch FROM pending WHERE id = 1").fetchone()
        if not pending:
            return
        table, capacity, requests, slots = json.loads(pending[0])
        self.sheets.write(requests)
        with self.db:
            for number, key, row_hash in slots:
                self.db.execute("INSERT OR REPLACE INTO slots VALUES (?, ?, ?, ?)",
                                (table, number, key, row_hash))
            self.db.execute("UPDATE tabs SET capacity = ? WHERE name = ?", (capacity, table))
            self.db.execute("DELETE FROM pending WHERE id = 1")

    def sync_tab(self, table, current):
        tab_id, capacity = self.db.execute(
            "SELECT sheet_id, capacity FROM tabs WHERE name = ?", (table,)
        ).fetchone()
        slots = self.stored_slots(table)
        retained = {key: (number, row_hash) for number, (key, row_hash) in slots.items() if key in current}
        free = iter(number for number, (key, _) in slots.items() if key not in current)
        next_row = max(slots, default=1) + 1
        changes = {number: (None, None, [""] * len(TABLES[table][0].split()))
                   for number, (key, _) in slots.items() if key is not None and key not in current}
        counts = [0, 0, len(changes)]
        for key, values in current.items():
            row_hash = digest(values)
            if key in retained:
                number, previous_hash = retained[key]
                if row_hash == previous_hash:
                    continue
                counts[1] += 1
            else:
                number = next(free, None)
                if number is None:
                    number = next_row
                    next_row += 1
                counts[0] += 1
            changes[number] = (key, row_hash, values)
        requests = []
        changes_to_save = []
        size = 1024
        for number, (key, row_hash, values) in sorted(changes.items()):
            request = update_cells(tab_id, number, values)
            request_size = len(packed(request).encode()) + 1
            if requests and size + request_size > BATCH_BYTES:
                capacity = self.send(table, tab_id, capacity, requests, changes_to_save)
                requests, changes_to_save, size = [], [], 1024
            requests.append(request)
            changes_to_save.append((number, key, row_hash))
            size += request_size
        if requests:
            self.send(table, tab_id, capacity, requests, changes_to_save)
        return counts

    def send(self, table, tab_id, capacity, requests, slots):
        largest = slots[-1][0]
        if largest > capacity:
            capacity = largest
            requests.insert(0, resize(tab_id, capacity))
        with self.db:
            self.db.execute("INSERT INTO pending VALUES (1, ?)",
                            (packed((table, capacity, requests, slots)),))
        self.finish_pending()
        return capacity

    def run(self, snapshot):
        self.finish_pending()
        if not self.db.execute("SELECT 1 FROM target").fetchone():
            self.prepare()
        totals = [0, 0, 0]
        for table, current in snapshot.items():
            totals = [total + count for total, count in zip(totals, self.sync_tab(table, current))]
        return totals

def main():
    parser = argparse.ArgumentParser(description="Sync CFTracker application data to Google Sheets")
    parser.add_argument("command", choices=("run", "rebuild-map", "verify"))
    args = parser.parse_args()
    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        state = Path(os.environ["SHEETS_SYNC_STATE_DIR"])
        destination = os.environ["SHEETS_SYNC_SPREADSHEET_ID"]
        if not re.fullmatch(r"[A-Za-z0-9_-]+", destination):
            raise RuntimeError("Invalid SHEETS_SYNC_SPREADSHEET_ID")
        credentials = Path(os.environ["SHEETS_SYNC_CREDENTIALS"])
        with (state / "sync.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RuntimeError("Another Sheets sync command is running") from None
            with contextlib.closing(sqlite3.connect(state / "sync.sqlite3")) as db:
                sync = Sync(db, GoogleSheets(destination, credentials), destination)
                if args.command == "run":
                    inserted, updated, removed = sync.run(read_snapshot())
                    logging.info("Sync complete. Inserted %d, updated %d, removed %d.",
                                 inserted, updated, removed)
                elif args.command == "rebuild-map":
                    sync.prepare(rebuild=True)
                    logging.info("Sheet row map rebuilt.")
                else:
                    if not db.execute("SELECT 1 FROM target").fetchone():
                        raise RuntimeError("Run the initial sync before verifying")
                    if db.execute("SELECT 1 FROM pending").fetchone():
                        raise RuntimeError("A batch is pending. Run the sync before verifying.")
                    sync.verify()
                    logging.info("Sheet contents match the local map.")
    except RuntimeError as error:
        logging.error("%s", error)
        return 1
    except (KeyError, OSError, ValueError, sqlite3.Error, subprocess.TimeoutExpired) as error:
        logging.error("Sync failed (%s). Check credentials, connectivity, and local state.", type(error).__name__)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
