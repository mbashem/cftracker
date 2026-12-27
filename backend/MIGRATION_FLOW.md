# Database Migration Flow

This document explains CFTracker's migration ordering, checksum protection, rollback behavior, and schema-drift detection.

## Migration sequence

| Version | Migration | Responsibility |
| --- | --- | --- |
| `000001` | `add_migration_checksums` | Creates `migration_meta.migration_checksums` and `migration_meta.table_migrations`. |
| `000002` | `create_users` | Creates `users`, its timestamp function, and its update trigger. |
| `000003` | `create_lists` | Creates `lists`, including its user foreign key and uniqueness constraint. |
| `000004` | `create_list_items` | Creates `list_items`, including its list foreign key and composite primary key. |
| `000005` | `add_list_item_practice` | Adds nullable list-specific practice fields and enums. |
| `000006` | `create_user_problem_ratings` | Creates the table for personal ratings keyed by account and problem. |
| `000007` | `sparse_list_order` | BIGINT sparse positions, deterministic redistribution, and deferred uniqueness/range constraints. |
| `000008` | `add_list_item_count` | Adds and backfills the internal list item counter maintained by application transactions. |
| `000009` | `rename_practice_difficulty` | Renames the PostgreSQL enum value from `difficult` to `hard`. |
| `000010` | `create_auth_sessions` | Creates tables for refresh token families and token digests. |
| `000011` | `rename_refresh_token_families` | Renames the family table and related schema objects while preserving token and family rows. |

Migration metadata comes first so every application-table migration can be registered and checksummed. Its down migration intentionally retains this metadata so integrity checks continue to work after a full rollback.

Version 5 leaves existing practice fields null and preserves list item timestamps. Its down migration drops the practice columns and enum types while keeping list items and their ordering. Version 6 creates the personal rating table. Rolling back to version 5 removes the rating table and preserves the practice fields. See [practice records](PRACTICE_RECORDS.md).

## Migrate up

The Makefile treats `.env` as a fallback: existing exported variables (including empty values) take precedence over the same keys in `.env`, and Make command-line assignments take precedence over both. `MIGRATION_DATABASE_URL` selects an explicit migration target; when unset, it falls back to `DATABASE_URL`. A dedicated migration target in `.env` still takes precedence over the `DATABASE_URL` fallback, so check both settings when selecting a database.

To select the target explicitly for an operation:

```sh
make migrate-up MIGRATION_DATABASE_URL="$DATABASE_URL"
```

An empty selected URL stops the command before migration. The same environment precedence applies to the reference and test database settings loaded by Make.

Running:

```sh
make migrate-up
```

performs three phases:

```text
Verify historical checksums
            |
            v
Apply pending migrations with golang-migrate
            |
            v
Record checksums for newly applied migrations
```

The corresponding Makefile commands are effectively:

```sh
go run ./cmd/migration-check ...
golang-migrate ... up
go run ./cmd/migration-check ... -sync
```

The generic step-based migration command and rollback commands follow the same verify-before, synchronize-after structure.

## Checksum verification

The migration checker scans the migrations directory and requires exactly one up file and one down file for every version. It computes a SHA-256 checksum from the exact bytes of each file.

PostgreSQL stores the following values in `migration_meta.migration_checksums`:

```text
version
up_checksum
down_checksum
recorded_at
```

The checker does not contain a hard-coded metadata migration version. It uses database state:

| Database state | Result | Reason |
| --- | --- | --- |
| Version `0`, checksum table absent | Continue | A fresh database has not run its first migration. |
| Version greater than `0`, checksum table absent | Stop | Every migrated database must contain checksum metadata. |
| Stored and calculated checksums match | Continue | The historical migration is unchanged. |
| A stored checksum differs | Stop | An applied migration was edited. |
| An applied version has no checksum | Stop | The supported synchronization flow was bypassed or failed. |
| A recorded migration file is missing | Stop | Migration history was deleted or is incomplete. |

Changing SQL, comments, or whitespace changes the checksum. Once a migration has been applied or shared, create a new migration instead of editing the historical file.

Check integrity without applying migrations:

```sh
make migrate-check
```

The checker can also run directly. When `-database` is omitted, it reads `DATABASE_URL` from the process environment or local `.env` file. An explicit flag takes precedence:

```sh
go run ./cmd/migration-check
go run ./cmd/migration-check -database='postgres://...'
```

If `schema_migrations` is marked dirty, both checking and `-sync` stop with the migration version before accessing checksums. Inspect the database and determine which migration changes took effect before resuming.

## Rollbacks

### Full rollback

```sh
make migrate-down
```

This removes every application table. Migration metadata remains available for named rollbacks and integrity checks.

### Step rollback

```sh
make migrate direction=down steps=1
```

This moves backward by the requested number of migration versions.

### Named table rollback

```sh
make migrate-down table=lists
```

The Makefile does not contain table-specific migration versions. It passes the table name to `cmd/migration-target`, which reads the rollback target from `migration_meta.table_migrations`.

| Requested table | Target version | Result |
| --- | --- | --- |
| `auth_refresh_token_families` or `auth_refresh_tokens` | `9` | Removes all refresh token families and token digests. |
| `user_problem_ratings` | `5` | Removes personal ratings and rolls back sparse positions and item counters. Preserves lists, practice fields, and relative item order. |
| `list_items` | `3` | Removes list items; keeps lists and users. |
| `lists` | `2` | Removes list items and lists; keeps users. |
| `users` | `1` | Removes all application tables; keeps migration metadata. |

Dependencies remain safe because `golang-migrate` rolls migrations back in reverse version order.

## Schema-drift detection

Checksums detect changed migration files. They cannot detect SQL executed directly against a database.

The schema check requires the PostgreSQL `pg_dump` command. On macOS with Homebrew, install the PostgreSQL client tools and put them on `PATH`:

```sh
brew install libpq
echo 'export PATH="$(brew --prefix libpq)/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
pg_dump --version
```

Create a separate, clean, disposable reference database. Never use the target application's database as the reference:

```sh
dropdb -h localhost -U postgres --if-exists cftracker_migration_reference
createdb -h localhost -U postgres cftracker_migration_reference
```

Then run the schema check:

```sh
make migrate-check-schema \
  reference_database_url='postgres://postgres:postgrespw@localhost:5432/cftracker_migration_reference?sslmode=disable'
```

The command:

1. Applies current migrations to the reference database.
2. Runs `pg_dump --schema-only` against the target and reference databases.
3. Removes ownership, privilege, comment, and generated restriction noise.
4. Compares the resulting schema definitions.
5. Fails when a table, column, constraint, index, function, or trigger differs.

The target database is inspected but not migrated by this command. The reference database must be disposable and should use the same PostgreSQL major version as the target.

## Local migration tests

Run the complete migration lifecycle test explicitly from the `backend` directory:

```sh
make test-migrations \
  TEST_DATABASE_ADMIN_URL='postgres://postgres:postgrespw@localhost:5432/postgres?sslmode=disable' \
  TEST_DATABASE_URL='postgres://postgres:postgrespw@localhost:5432/cftracker_test?sslmode=disable' \
  SCHEMA_REFERENCE_DATABASE_URL='postgres://postgres:postgrespw@localhost:5432/cftracker_test_reference?sslmode=disable'
```

This target is not part of `make test`, `make test-all`, or any CI workflow. PostgreSQL must already be running, and `createdb`, `dropdb`, `pg_dump`, and `psql` must be available on `PATH`. The command never starts, stops, removes, or recreates a database container.

The names `cftracker_test` and `cftracker_test_reference` are reserved as disposable databases for this command. At startup it removes leftovers from an interrupted or crashed earlier run without forcing active connections to close, then recreates both databases. It verifies that all three URLs connect to the expected PostgreSQL server and databases and removes only those two databases when it exits. If either database is actively in use, PostgreSQL rejects the initial drop and the test stops without disrupting that connection.

The test verifies:

1. A fresh migration reaches version `9` with all application tables.
2. A full rollback removes every application table and can be reapplied.
3. Named rollbacks stop at the registered `list_items`, `lists`, and `users` boundaries.
4. Changing a copied applied migration fails with the expected checksum error.
5. Adding a column directly to the target fails comparison with the clean reference schema.
6. Upgrading seeded version-4 items leaves practice uninitialized and preserves timestamps; rolling version 5 back and reapplying preserves list items and removes prior practice data.
7. Version 8 backfills populated and empty lists, preserves item data and timestamps, and restores correct counters after rollback and reapplication.
8. Version 9 preserves saved practice difficulty through the rename, rollback, and reapplication.

## Code review map

| File | Responsibility |
| --- | --- |
| `Makefile` | Orchestrates verification, migration, checksum synchronization, and schema comparison. |
| `cmd/migration-check/main.go` | Discovers migration pairs, computes hashes, validates history, and records new checksums. |
| `cmd/migration-target/main.go` | Resolves a table name to its rollback version. |
| `scripts/check-schema-drift.sh` | Compares normalized PostgreSQL schema dumps. |
| `tests/integration/migrations/test-migrations.sh` | Runs the explicitly requested migration lifecycle and negative tests against disposable databases. |
| `migrations/*.sql` | Defines ordered up and down schema changes. |

Review these invariants when changing migration code:

- Every version has one up file and one down file.
- Applied migration files are immutable.
- Corrections are introduced through a new migration version.
- Application tables register their rollback target in PostgreSQL.
- Checksum metadata survives rollback.
- Schema checks use a clean disposable reference database.
- Local migration tests create and remove only their fixed disposable databases.

Version 7 preserves practice and timestamps while redistributing positions. Rollback renumbers to zero-based INTEGER positions. Coordinate deployment because the previous binary still accepts arbitrary positions. See [list operations](LIST_OPERATIONS.md).

Version 8 adds `lists.item_count` with a zero default and a nonnegative constraint, then backfills actual counts. It adds no trigger and imposes no quota constraint on existing oversized lists. Application add/remove transactions maintain this internal value. Direct SQL writers must do so explicitly. Rollback drops the column and leaves all list items intact. Stop earlier item writers for the coordinated migration and backend update.

Version 9 renames the existing difficulty enum value in place, so saved records keep their difficulty and timestamps. Rollback restores the previous enum name. Coordinate this migration with the matching backend and frontend.
