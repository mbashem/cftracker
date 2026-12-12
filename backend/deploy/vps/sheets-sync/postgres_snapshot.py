import json
import subprocess

from row_data import TABLES, PostgresSnapshot, encode, identity

def read_snapshot() -> PostgresSnapshot:
    queries = []
    for table, (headers, key_columns) in TABLES.items():
        columns = headers.split()
        fields = ", ".join(f"{column}::text" for column in columns)
        order = ", ".join(columns[:key_columns])
        queries.append(
            f"SELECT json_build_object('table', '{table}', 'row', "
            f"json_build_array({fields})) FROM public.{table} ORDER BY {order};"
        )

    # Read all tables at the same point in time so cross-table changes agree.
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

    # Pass only a complete snapshot to the sync engine, which treats missing keys as deletions.
    snapshot: PostgresSnapshot = {table: {} for table in TABLES}
    for line in result.stdout.split("\n"):
        if not line:
            continue
        record = json.loads(line)
        table = record["table"]
        row = [encode(value) for value in record["row"]]
        key = identity(row, TABLES[table].key_column_count)
        if key in snapshot[table]:
            raise RuntimeError(f"{table}: duplicate PostgreSQL key")
        snapshot[table][key] = row
    return snapshot
