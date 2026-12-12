import hashlib
import json
from typing import NamedTuple, TypeAlias

TableName: TypeAlias = str
DatabaseRowKey: TypeAlias = str  # JSON-encoded primary key, including composite keys.
SyncedRowHash: TypeAlias = str  # SHA-256 digest of the encoded cell values.
EncodedRow: TypeAlias = list[str]
TableSnapshot: TypeAlias = dict[DatabaseRowKey, EncodedRow]
PostgresSnapshot: TypeAlias = dict[TableName, TableSnapshot]

class TableColumns(NamedTuple):
    headers: str
    key_column_count: int

# The key columns come first so both snapshots and Sheets rows yield the same identity.
TABLES: dict[TableName, TableColumns] = {
    "users": TableColumns("id github_id github_username email avatar_url cf_handle "
                          "cf_verified_handle admin created_at updated_at", key_column_count=1),
    "lists": TableColumns("id user_id name created_at updated_at item_count", key_column_count=1),
    "list_items": TableColumns("list_id problem_id position created_at updated_at status help_used "
                               "solved_on time_spent notes difficulty", key_column_count=2),
    "user_problem_ratings": TableColumns("user_id problem_id rating", key_column_count=2),
}

def packed(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

def encode(value: str | None) -> str:
    # Keep SQL NULL distinct from empty text and from a literal null marker.
    if value is None:
        return r"\N"
    if value.startswith("\\"):
        return "\\" + value
    return value

def identity(row: EncodedRow, key_columns: int) -> DatabaseRowKey:
    return packed(row[:key_columns])

def digest(row: EncodedRow) -> SyncedRowHash:
    return hashlib.sha256(packed(row).encode()).hexdigest()
