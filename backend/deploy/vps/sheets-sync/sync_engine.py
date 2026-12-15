import json
import sqlite3
from typing import NamedTuple, Protocol, TypeAlias

from google_sheets import SheetsBatchRejected, SheetRequest, SheetTabTitle, TabProperties, resize, update_cells
from row_data import (
    TABLES, DatabaseRowKey, EncodedRow, PostgresSnapshot, SyncedRowHash, TableName,
    TableSnapshot, digest, identity, packed,
)

BATCH_BYTES = 1_500_000
ROW_MAP_FORMAT = 2

SheetRowNumber: TypeAlias = int  # One-based, including the header row.
# A pending write with a null key and hash clears the row and frees the slot.
OccupiedRow: TypeAlias = tuple[DatabaseRowKey, SyncedRowHash]
SheetRowMap: TypeAlias = dict[SheetRowNumber, OccupiedRow]
SlotUpdate: TypeAlias = tuple[SheetRowNumber, DatabaseRowKey | None, SyncedRowHash | None]
PlannedRowWrite: TypeAlias = tuple[DatabaseRowKey | None, SyncedRowHash | None, EncodedRow]

class RecoveredTabRows(NamedTuple):
    occupied_rows: SheetRowMap
    free_rows: set[SheetRowNumber]

class SyncCounts(NamedTuple):
    inserted: int
    updated: int
    removed: int

class SheetsClient(Protocol):
    def tabs(self) -> dict[SheetTabTitle, TabProperties]: ...

    def values(self, table: TableName) -> list[EncodedRow]: ...

    def write(self, requests: list[SheetRequest], retry: bool = True) -> None: ...

def read_tab_rows(rows: list[EncodedRow], table: TableName) -> RecoveredTabRows:
    headers, key_columns = TABLES[table]
    columns = headers.split()
    if not rows or rows[0] != columns:
        raise RuntimeError(f"{table}: expected the configured header")

    occupied_rows: SheetRowMap = {}
    free_rows: set[SheetRowNumber] = set()
    keys: set[DatabaseRowKey] = set()
    for number, values in enumerate(rows[1:], start=2):
        if len(values) > len(columns) or any(not isinstance(value, str) for value in values):
            raise RuntimeError(f"{table}: unexpected sheet value or column")
        # Restore omitted trailing blanks so read-back hashes match the original writes.
        values = values + [""] * (len(columns) - len(values))
        if not any(values):
            free_rows.add(number)
            continue
        if not all(values[:key_columns]):
            raise RuntimeError(f"{table}: missing primary key on row {number}")
        key = identity(values, key_columns)
        if key in keys:
            raise RuntimeError(f"{table}: duplicate key on row {number}")
        keys.add(key)
        occupied_rows[number] = (key, digest(values))
    return RecoveredTabRows(occupied_rows, free_rows)

class SheetsSync:
    def __init__(self, row_map_db: sqlite3.Connection, sheets: SheetsClient, spreadsheet_id: str) -> None:
        self.db = row_map_db
        self.sheets = sheets
        self.spreadsheet_id = spreadsheet_id

        row_map_db.executescript("""
            PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS target (id TEXT PRIMARY KEY, format INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS tabs (name TEXT PRIMARY KEY, sheet_id INTEGER, capacity INTEGER);
            CREATE TABLE IF NOT EXISTS slots (
                tab TEXT NOT NULL, row_number INTEGER NOT NULL, key TEXT, hash TEXT,
                PRIMARY KEY(tab, row_number), UNIQUE(tab, key)
            );
            CREATE TABLE IF NOT EXISTS free_slots (
                tab TEXT NOT NULL, row_number INTEGER NOT NULL, PRIMARY KEY(tab, row_number)
            );
            CREATE TABLE IF NOT EXISTS pending (id INTEGER PRIMARY KEY CHECK(id = 1), batch TEXT NOT NULL);
        """)
        saved_target = row_map_db.execute("SELECT id, format FROM target").fetchone()
        if saved_target and (saved_target[0] != spreadsheet_id or saved_target[1] not in (1, ROW_MAP_FORMAT)):
            raise RuntimeError("The local row map belongs to a different spreadsheet or format")
        if saved_target == (spreadsheet_id, 1):
            # Preserve previously cleared rows when upgrading an existing SQLite map.
            with row_map_db:
                row_map_db.execute("INSERT INTO free_slots SELECT tab, row_number FROM slots WHERE key IS NULL")
                row_map_db.execute("DELETE FROM slots WHERE key IS NULL")
                row_map_db.execute("UPDATE target SET format = ?", (ROW_MAP_FORMAT,))

    def _initialize_row_map(self) -> None:
        """Set up the managed tabs on the first run against an empty sheet."""
        self._load_row_map_from_sheets(allow_tab_setup=True)

    def rebuild_row_map(self) -> None:
        """Recover SQLite row assignments from the existing tabs on operator request."""
        self._load_row_map_from_sheets(allow_tab_setup=False)

    def _load_row_map_from_sheets(self, *, allow_tab_setup: bool) -> None:
        if self.db.execute("SELECT 1 FROM pending").fetchone():
            raise RuntimeError("A batch is pending. Run the sync to recover it before rebuilding.")

        # Validate every existing tab before changing any headers or row assignments.
        tabs = self.sheets.tabs()
        rows = {table: self.sheets.values(table) if table in tabs else [] for table in TABLES}
        if allow_tab_setup and any(len(values) > 1 for values in rows.values()):
            raise RuntimeError("Managed tabs contain data. Run rebuild-map before resuming writes.")
        if not allow_tab_setup and any(not values for values in rows.values()):
            raise RuntimeError("A managed tab or its header is missing")
        recovered_rows = {table: read_tab_rows(values, table) for table, values in rows.items() if values}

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
                requests: list[SheetRequest] = []
                if grid["columnCount"] < len(columns):
                    requests.append(resize(tab["sheetId"], grid["rowCount"], len(columns)))
                requests.append(update_cells(tab["sheetId"], 1, columns))
                self.sheets.write(requests)

        # Seed the map from Sheets during setup or recovery. Normal syncs track freed slots locally.
        with self.db:
            self.db.execute("DELETE FROM slots")
            self.db.execute("DELETE FROM free_slots")
            self.db.execute("DELETE FROM tabs")
            self.db.execute("INSERT OR IGNORE INTO target VALUES (?, ?)", (self.spreadsheet_id, ROW_MAP_FORMAT))
            for table in TABLES:
                tab = tabs[table]
                self.db.execute("INSERT INTO tabs VALUES (?, ?, ?)",
                                (table, tab["sheetId"], tab["gridProperties"]["rowCount"]))
                recovered_tab = recovered_rows.get(table)
                if recovered_tab is None:
                    continue
                self.db.executemany("INSERT INTO slots VALUES (?, ?, ?, ?)", (
                    (table, number, key, row_hash) for number, (key, row_hash) in recovered_tab.occupied_rows.items()
                ))
                self.db.executemany("INSERT INTO free_slots VALUES (?, ?)", (
                    (table, number) for number in recovered_tab.free_rows
                ))

    def occupied_slots(self, table: TableName) -> SheetRowMap:
        return {number: (key, row_hash) for number, key, row_hash in self.db.execute(
            "SELECT row_number, key, hash FROM slots WHERE tab = ? ORDER BY row_number", (table,)
        )}

    def free_slots(self, table: TableName) -> set[SheetRowNumber]:
        return {number for number, in self.db.execute("SELECT row_number FROM free_slots WHERE tab = ?", (table,))}

    def verify(self) -> None:
        if not self.db.execute("SELECT 1 FROM target").fetchone():
            raise RuntimeError("Run the initial sync before verifying")
        if self.db.execute("SELECT 1 FROM pending").fetchone():
            raise RuntimeError("A batch is pending. Run the sync before verifying.")

        # A partial row map could otherwise pass by silently skipping a managed tab.
        registered_tabs: dict[TableName, int] = dict(self.db.execute("SELECT name, sheet_id FROM tabs"))
        missing_tabs = TABLES.keys() - registered_tabs.keys()
        unexpected_tabs = registered_tabs.keys() - TABLES.keys()
        if missing_tabs:
            raise RuntimeError(f"Local row map is missing managed tabs: {', '.join(sorted(missing_tabs))}")
        if unexpected_tabs:
            raise RuntimeError(f"Local row map has unexpected tabs: {', '.join(sorted(unexpected_tabs))}")

        tabs = self.sheets.tabs()
        for table, tab_id in registered_tabs.items():
            tab = tabs.get(table)
            if tab is None or tab.get("sheetId") != tab_id:
                raise RuntimeError(f"{table}: sheet ID does not match local state")
            observed = read_tab_rows(self.sheets.values(table), table).occupied_rows
            expected = self.occupied_slots(table)
            if observed != expected:
                raise RuntimeError(f"{table}: sheet data does not match local state")

    def finish_pending(self, *, newly_queued: bool = False) -> None:
        pending_batch = self.db.execute("SELECT batch FROM pending WHERE id = 1").fetchone()
        if not pending_batch:
            return

        # Retry the exact cell writes if Google applied the batch before the response was lost.
        table, capacity, requests, slot_updates = json.loads(pending_batch[0])
        try:
            self.sheets.write(requests)
        except SheetsBatchRejected as error:
            # Only discard a batch when no earlier attempt could have reached Sheets.
            if newly_queued and error.first_attempt:
                with self.db:
                    self.db.execute("DELETE FROM pending WHERE id = 1")
                retry_message = "The next run will replan from the last confirmed row map."
            else:
                retry_message = "The next run will retry the exact saved batch because an earlier write may have landed."
            raise RuntimeError(
                f"Sheets sync stopped on {table}: Google rejected the batch "
                f"(HTTP {error.status}, row count {len(slot_updates)}). {retry_message}"
            ) from error

        # Commit the slot moves only after Google confirms the writes or clears.
        with self.db:
            for number, key, row_hash in slot_updates:
                if key is None:
                    self.db.execute("DELETE FROM slots WHERE tab = ? AND row_number = ?", (table, number))
                    self.db.execute("INSERT OR IGNORE INTO free_slots VALUES (?, ?)", (table, number))
                else:
                    self.db.execute("DELETE FROM free_slots WHERE tab = ? AND row_number = ?", (table, number))
                    self.db.execute("INSERT OR REPLACE INTO slots VALUES (?, ?, ?, ?)",
                                    (table, number, key, row_hash))
            self.db.execute("UPDATE tabs SET capacity = ? WHERE name = ?", (capacity, table))
            self.db.execute("DELETE FROM pending WHERE id = 1")

    def sync_tab(self, table: TableName, snapshot_rows: TableSnapshot) -> SyncCounts:
        tab_id, capacity = self.db.execute(
            "SELECT sheet_id, capacity FROM tabs WHERE name = ?", (table,)
        ).fetchone()
        occupied_rows = self.occupied_slots(table)
        free_rows = self.free_slots(table)

        # Keep surviving rows in place and offer deleted slots to new records in this run.
        retained_slots = {key: (number, row_hash) for number, (key, row_hash) in occupied_rows.items()
                          if key in snapshot_rows}
        deleted_rows = {number for number, (key, _) in occupied_rows.items() if key not in snapshot_rows}
        reusable_rows = iter(sorted(free_rows | deleted_rows))
        next_append_row = max(max(occupied_rows, default=1), max(free_rows, default=1)) + 1
        planned_writes: dict[SheetRowNumber, PlannedRowWrite] = {
            number: (None, None, [""] * len(TABLES[table].headers.split()))
            for number in deleted_rows
        }

        inserted, updated, removed = 0, 0, len(planned_writes)
        for key, values in snapshot_rows.items():
            row_hash = digest(values)
            if key in retained_slots:
                number, previous_hash = retained_slots[key]
                if row_hash == previous_hash:
                    continue
                updated += 1
            else:
                reusable_row = next(reusable_rows, None)
                if reusable_row is None:
                    number = next_append_row
                    next_append_row += 1
                else:
                    number = reusable_row
                inserted += 1
            planned_writes[number] = (key, row_hash, values)

        requests: list[SheetRequest] = []
        slot_updates: list[SlotUpdate] = []
        batch_size = 1024
        for number, (key, row_hash, values) in sorted(planned_writes.items()):
            request = update_cells(tab_id, number, values)
            request_size = len(packed(request).encode()) + 1
            if requests and batch_size + request_size > BATCH_BYTES:
                capacity = self.send_batch(table, tab_id, capacity, requests, slot_updates)
                requests, slot_updates, batch_size = [], [], 1024
            requests.append(request)
            slot_updates.append((number, key, row_hash))
            batch_size += request_size
        if requests:
            self.send_batch(table, tab_id, capacity, requests, slot_updates)
        return SyncCounts(inserted, updated, removed)

    def send_batch(
        self, table: TableName, tab_id: int, capacity: int, requests: list[SheetRequest],
        slot_updates: list[SlotUpdate],
    ) -> int:
        last_row_number = slot_updates[-1][0]
        if last_row_number > capacity:
            capacity = last_row_number
            requests.insert(0, resize(tab_id, capacity))

        # Record the batch before contacting Google so a crash cannot lose its row assignments.
        with self.db:
            self.db.execute("INSERT INTO pending VALUES (1, ?)",
                            (packed((table, capacity, requests, slot_updates)),))
        self.finish_pending(newly_queued=True)
        return capacity

    def run(self, snapshot: PostgresSnapshot) -> SyncCounts:
        # Reconcile unconfirmed writes before allocating slots from the current snapshot.
        self.finish_pending()
        if not self.db.execute("SELECT 1 FROM target").fetchone():
            self._initialize_row_map()

        inserted = updated = removed = 0
        for table, snapshot_rows in snapshot.items():
            counts = self.sync_tab(table, snapshot_rows)
            inserted += counts.inserted
            updated += counts.updated
            removed += counts.removed
        return SyncCounts(inserted, updated, removed)
