# Backend

See [ARCHITECTURE.md](ARCHITECTURE.md) for the complete route reference, source path map, request and data flows, UML diagrams, and deployment state boundaries.

## Configuration

For local development, create `.env` from the committed example and replace its placeholder values:

```sh
cp .env.example .env
```

The API loads `.env` when that file exists. Values already present in the process environment take precedence. A `.env` file is not required when the deployment environment provides configuration directly.

Required variables (`JWT_SECRET` is optional when a signing keyring is configured):

```env
GITHUB_CLIENT_ID=replace-with-github-client-id
GITHUB_CLIENT_SECRET=replace-with-github-client-secret
DATABASE_URL=postgres://postgres:postgrespw@localhost:5432/cftracker?sslmode=disable
JWT_SECRET=replace-with-generated-secret
CORS_ALLOWED_ORIGINS=http://localhost:5173
```

Generate `JWT_SECRET` with `openssl rand -base64 32`; it must contain at least 32 bytes of unpredictable data.

`JWT_TTL` controls the lifetime of newly issued access tokens and defaults to
`24h` (one day). `REFRESH_TOKEN_TTL` defaults to `720h` (30 days) and applies to each
new refresh token. `REFRESH_TOKEN_FAMILY_TTL` defaults to `2160h` (90 days) and starts
at sign-in. Set these as Go durations. `JWT_TTL` must be at least one second
and shorter than `REFRESH_TOKEN_TTL`, which may be at most `REFRESH_TOKEN_FAMILY_TTL`.
Changes take effect after restarting the API. Existing access tokens and refresh
token families retain their recorded expiration.

### JWT signing-key rotation

By default, `JWT_SECRET` signs new tokens with key ID `default` and verifies old
tokens without a key ID. Existing installations need no configuration change.
To rotate keys, configure a JSON keyring and a list of active signing key IDs:

```env
JWT_ACTIVE_KEY_IDS='["rotation-2"]'
JWT_KEYS='{"default":"REPLACE_WITH_EXISTING_SECRET","rotation-2":"REPLACE_WITH_NEW_RANDOM_SECRET"}'
```

Replace both placeholders before use. Each secret needs at least 32 bytes of
unpredictable data; generate a fresh value with `openssl rand -base64 32`.
Keep these settings in protected backend environment files, never in Git or an
image. Single quotes around the JSON work with `.env` and Compose `env_file`.
Docker CLI `docker run --env-file` preserves those outer quotes, so its file
must instead contain unquoted JSON:

```env
JWT_ACTIVE_KEY_IDS=["rotation-2"]
JWT_KEYS={"default":"REPLACE_WITH_EXISTING_SECRET","rotation-2":"REPLACE_WITH_NEW_RANDOM_SECRET"}
```

When injecting a process environment directly, also supply the JSON without
outer quotes. The active list must be nonempty, contain unique nonempty IDs, and
reference keys in `JWT_KEYS`. Invalid configuration stops startup.

Each new token uses a uniformly random active key and records its ID in `kid`.
Verification selects that ID directly from all configured keys. For multiple
signing keys, use an array such as `["rotation-2","rotation-3"]` and include both
secrets in `JWT_KEYS`. Keys outside the active list only verify existing tokens.

1. Retain the existing `JWT_SECRET` and include it as `default` in `JWT_KEYS`.
   That preserves both older tokens without a key ID and tokens issued by the
   default configuration. Use a new, unique ID for the new secret.
2. Restart/recreate the backend with both keys and only the new ID in the active
   list to stop issuing with the old key. On multiple instances, distribute the
   keyring everywhere before changing active lists. Multiple active IDs are
   supported, but retirement starts only after every instance stops signing with
   the retiring key.
3. Retain old keys until all tokens they signed have expired, measured from the
   last issuance using each key. Account for the lifetime used at issuance and
   any clock differences; shortening `JWT_TTL` does not shorten existing tokens.
4. Remove the retired ID from `JWT_KEYS`. Remove `JWT_SECRET` too when no tokens
   without a key ID need it, then restart/recreate the backend. Removing a key
   invalidates tokens signed by it. Unknown, empty, or nonstring IDs are rejected;
   there is no fallback to another key for a token that supplies an ID.

For a compromised secret, remove every keyring entry containing it and its legacy
`JWT_SECRET` value immediately instead of waiting for expiry. Affected users must
log in again. Do not reuse an ID for a different secret or roll back to a retired
key configuration. Signing-key rotation takes effect on restart. All accepted access tokens must
use HS256 and include an unexpired `exp` claim.

Optional variables:

```env
PORT=8080
JWT_TTL=24h
REFRESH_TOKEN_TTL=720h
REFRESH_TOKEN_FAMILY_TTL=2160h
EXTERNAL_API_TIMEOUT=10s
DATABASE_TIMEOUT=5s
HTTP_READ_HEADER_TIMEOUT=5s
HTTP_READ_TIMEOUT=10s
HTTP_WRITE_TIMEOUT=30s
HTTP_IDLE_TIMEOUT=60s
HTTP_SHUTDOWN_TIMEOUT=30s
API_RATE_PER_MINUTE=60
WRITE_RATE_PER_MINUTE=30
AUTH_RATE_PER_MINUTE=10
CODEFORCES_COOLDOWN=1m
# Set to your hosting proxy's IP addresses/CIDRs when deployed behind one:
# TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8
```

`PORT` defaults to `8080`. `EXTERNAL_API_TIMEOUT` accepts Go duration values such as `5s` or `1m` and defaults to `10s`. `CORS_ALLOWED_ORIGINS` requires at least one valid HTTP or HTTPS origin without paths, queries, fragments, or credentials; separate multiple origins with commas. Invalid entries are logged and skipped, but an empty or entirely invalid list stops startup during configuration loading, before database initialization, with `CORS_ALLOWED_ORIGINS must contain at least one valid HTTP or HTTPS origin`. Do not use `*` because the API allows credentialed CORS requests. With valid configuration, requests without an `Origin` header remain usable for health checks and direct API clients.

GitHub sign-in starts at `/api/v1/auth/github/login`. The handler selects the request's `Origin`, or the `Referer` origin for browser navigation when `Origin` is absent, and requires an exact match in `CORS_ALLOWED_ORIGINS`. Missing or unlisted origins receive `400`. GitHub returns directly to that origin plus `/callback/auth-gh`; the frontend forwards code and state to `/api/v1/auth/github/callback` with cookies included. The same derived callback URL is used during code exchange, without mutating shared OAuth configuration. No redirect environment variable or alternate-domain parameter is supported. Register each frontend callback URL in the GitHub OAuth app as well: the backend allowlist does not override GitHub callback restrictions. A new login replaces the pending state cookie. HTTPS proxies must set `X-Forwarded-Proto: https` so the state cookie is marked `Secure`.

The frontend first requests the login endpoint with `?validate_only=true`.
An allowed origin receives `200 {"status":"ready"}` without a redirect, state
generation, or cookie change. Failures stay on the frontend and show a message;
CORS-blocked responses use a fallback because browsers hide their bodies. Only
after validation succeeds does the browser navigate to the normal login URL,
preserving top-level state-cookie creation. Login responses use `Cache-Control:
no-store`; the check is uncached and uses the login rate-limit budget. Deploy the
backend support before the frontend update. This check does not predict later
GitHub/provider failures or replace the allowlist checks on login and callback.

### Token authentication rollout

Apply migrations through `000010_create_refresh_token_families` before starting the updated
backend. Release it alongside clients that read `accessToken` and
`refreshToken` from the GitHub callback. Clients that read the old `token`
field require an update, including the bundled API tester. To require sign-in
again at cutover, switch to a fresh signing key and remove all legacy
verification secrets. Reducing `JWT_TTL` alone leaves existing JWTs valid
until their original expiration.

The [authentication API reference](api-documentation.html#authentication)
documents refresh and logout. Refresh and logout accept JSON credentials
without cookies. Clients must serialize refresh requests for the same
refresh token family and replace the refresh token after success. If a response is lost
after rotation commits, signing in again avoids replaying a consumed token.
GitHub sign-in still requires the OAuth state cookie, so browser cookie
restrictions can affect initial sign-in across unrelated sites.

`DATABASE_TIMEOUT` is a positive Go duration, defaulting to `5s`. Every application repository operation derives a timeout from the HTTP request context. Its budget includes waiting for a pooled connection, executing SQL, reading rows, and all queries in a multi-step operation or transaction. A client cancellation or earlier parent deadline takes effect first. Provider calls keep their separate `EXTERNAL_API_TIMEOUT` budget; `DATABASE_TIMEOUT` is not an overall HTTP request timeout or a migration-command timeout. Database failures, including timeouts, retain the existing operation-specific HTTP `500` responses.

Five seconds is a conservative starting value for this API's small CRUD operations, not a universal standard or a normal latency target. Healthy queries should finish well below it. Measure database latency and pool waits in production; shorten the budget when those measurements support it, and investigate slow queries or locks before increasing it. The request-context/derived-timeout pattern follows [Go's database cancellation guidance](https://go.dev/doc/database/cancel-operations), whose example also uses five seconds. Keep proxy request budgets large enough for endpoints that perform sequential provider and database operations.

## HTTP server lifecycle

Gin handles routes and middleware through an explicit Go `http.Server`; the API does not use `router.Run()`. The server package creates and owns the TCP listener through `ListenAndServe`, so `main` does not manage network sockets. The optional settings above accept positive Go durations. Empty values use these defaults, and malformed, zero, or negative values stop startup.

After binding successfully, the server logs its actual listening address and port, for example `HTTP server listening on [::]:8080`. A failed bind returns an error instead of logging a successful listener.

| Setting | Default | Scope |
| --- | --- | --- |
| `HTTP_READ_HEADER_TIMEOUT` | `5s` | Reading request headers |
| `HTTP_READ_TIMEOUT` | `10s` | Reading the entire request, including headers and body |
| `HTTP_WRITE_TIMEOUT` | `30s` | Response-write deadline; for the current HTTP listener, starts after headers and also includes body reading and handler work before writing |
| `HTTP_IDLE_TIMEOUT` | `60s` | Waiting for the next request on a keep-alive connection |
| `HTTP_SHUTDOWN_TIMEOUT` | `30s` | Waiting for active requests to finish after a termination signal |

These defaults are starting budgets for small JSON requests, not universal standards. Socket deadlines complement the 16 KiB body cap and the existing database/provider context deadlines. `WriteTimeout` does not automatically cancel handler work or guarantee a JSON timeout response; a client may see a failed/closed connection. Keep it large enough for sequential body reading, provider calls, database operations, and response writing, especially if their budgets are increased.

On `SIGTERM` or `SIGINT`, the API closes its listener and idle connections through `Shutdown`, then waits for active requests. The signal context is not used as the request base context, and shutdown uses a fresh background-derived timeout, so active work can finish during draining. `main` waits for the drain before closing PostgreSQL. A normal shutdown treats `http.ErrServerClosed` as expected and exits successfully.

If the grace period expires or shutdown fails, the server force-closes remaining HTTP connections, reports the error, performs dependency cleanup, and exits with failure. Requests should honor cancellation; forced connection closure does not wait for handlers that ignore it. Unexpected serving/listener failures are also reported, and remaining server connections are closed. No WebSocket/hijacked connections are currently used; future support would need its own shutdown handling.

Configure the hosting platform to deliver `SIGTERM` to the API process and allow longer than `HTTP_SHUTDOWN_TIMEOUT` before `SIGKILL`—for example, 40 seconds with the default 30-second drain budget, leaving time for cleanup. The Docker command already executes the API directly. A hard kill cannot be drained. Align proxy request and termination budgets with these settings; this repository does not provision the platform's lifecycle settings. See [Go's server API](https://pkg.go.dev/net/http#Server) for timeout semantics and [Shutdown](https://pkg.go.dev/net/http#Server.Shutdown) for draining behavior.

## Request logging

Access logs omit query strings, including OAuth callback `code` and `state`. Panic recovery excludes raw requests, headers, and panic values. Configure the same filtering in hosting proxy logs; see [LOGGING.md](LOGGING.md) for behavior, an NGINX example, and deployment verification.

## Rate limits

Request bodies, list-name writes, and account/item creation are also bounded. See [USAGE_LIMITS.md](USAGE_LIMITS.md) for the 16 KiB body cap, 100-character names, 20-list/1,000-item quotas, concurrency guarantees, and existing-data checks. Reads return complete stored data and rely on write-time quotas for collection size.

See [RATE_LIMITING.md](RATE_LIMITING.md) for the complete policy table, request-flow and sequence diagrams, token-bucket examples, endpoint coverage, configuration, client-IP handling, cleanup, and deployment limitations.

Defaults are 60 requests/minute per user for general traffic, 30/minute for writes, ten/minute per IP separately for login and callback, and one Codeforces attempt per user every 60 seconds. Ordinary traffic allows a burst of ten. Rejections return `429` with `Retry-After`; health probes are exempt. Configure `TRUSTED_PROXIES` for your actual hosting proxy. Allowances are process-local and reset on restart.

## Testing

See the [`TESTING.md`](TESTING.md) backend testing guide for the complete unit, integration, race, coverage, and database-safety workflow, including [centralized Python test commands](TESTING.md#python-checks).

Unit tests do not require PostgreSQL. Run the complete unit suite and race detector from the `backend` directory:

```sh
make test-unit
make test-race
```

The configuration, authentication middleware, JWT, and Codeforces verification-token tests can be run directly while working on those packages:

```sh
go test ./tests/unit/...
go test -race ./tests/unit/...
```

Configuration tests cover defaults, invalid values, process-environment precedence over `.env`, and database URL loading from `.env`. Authentication middleware tests cover rejected credentials, endpoint abortion, and propagation of a verified `int64 userId`. JWT tests cover generation, verification, expiration, signatures, signing methods, and invalid `userId` claims. Verification-token tests cover storage, replacement, deletion, expiration, and concurrent access.

The currently tested production files `configs/configs.go`, `internal/middlewares/auth.go`, `internal/utils/jwt.go`, and `internal/users/users_cfverification.go` each maintain 100% statement coverage. Integration tests require a disposable PostgreSQL database; follow the testing guide before running them.

## Database migrations

The API only opens and validates the database connection during startup. Apply schema changes separately from the `backend` directory. The Makefile uses `.env` as a fallback for unset variables; exported values win over the same keys in `.env`, and Make command-line assignments win over both. `MIGRATION_DATABASE_URL`, when set, selects the migration target instead of the `DATABASE_URL` fallback. See [migration environment precedence](MIGRATION_FLOW.md#migrate-up).

See [`MIGRATION_FLOW.md`](MIGRATION_FLOW.md) for a code-review guide to migration ordering, checksum verification, rollback behavior, and schema-drift detection.

```sh
make migrate-up
```

Inspect the current version:

```sh
make migrate-version
```

Roll back every applied migration:

```sh
make migrate-down
```

Roll back the migration that owns a specific table:

```sh
make migrate-down table=lists
make migrate-down table=list_items
make migrate-down table=users
```

The Makefile passes the table name to PostgreSQL. The database resolves its owning migration through `migration_meta.table_migrations`, so adding future tables does not require another Makefile case. Rollback still follows the dependency order `list_items -> lists -> users`: rolling back a parent also rolls back later dependent migrations.

Move a specific number of migrations in either direction:

```sh
make migrate direction=down steps=1
make migrate direction=up steps=2
```

Migration steps are ordered schema changes. Each migration file can manage one table or a related group of tables; targeting arbitrary tables directly would bypass migration version tracking.

Create the next pair of migration files:

```sh
make migrate-create name=add_feature
```

Run `make migrate-up` once as a deployment step before starting new application instances. Migrations are versioned in PostgreSQL, and the migration runner serializes concurrent attempts.

Applied migration files are immutable. Never edit or delete an existing migration after it has been applied or shared; create another migration for the correction. `make migrate-up` records SHA-256 checksums for both directions and stops when a previously recorded file has changed. Check them without applying anything:

```sh
make migrate-check
```

To detect schema changes made outside migrations, compare the target database with a separate clean reference database. The reference database is brought to the latest version and must be disposable; the target database is only inspected. Both databases should use the same PostgreSQL major version, and `pg_dump` must be installed:

```sh
make migrate-check-schema \
  reference_database_url='postgres://postgres:postgrespw@localhost:5432/cftracker_migration_reference?sslmode=disable'
```

Run the checksum check before deployment and the schema check against production from a trusted deployment environment.

Run the complete migration lifecycle and negative checks manually with `make test-migrations`. The command is intentionally excluded from default tests and automation; see [MIGRATION_FLOW.md](MIGRATION_FLOW.md#local-migration-tests) for its required disposable database URLs and safety behavior.

## Test without the frontend

Run these commands from the `backend` directory. They use a separate test database so existing development data is not affected.

Start PostgreSQL and reset the test database:

```sh
docker compose -f internal/db/docker-compose.yml up -d postgres

docker compose -f internal/db/docker-compose.yml exec -T postgres \
  dropdb -U postgres --if-exists cftracker_migration_test

docker compose -f internal/db/docker-compose.yml exec -T postgres \
  createdb -U postgres cftracker_migration_test

export DATABASE_URL='postgres://postgres:postgrespw@localhost:5432/cftracker_migration_test?sslmode=disable'
```

Apply the migrations and inspect the resulting tables:

```sh
make migrate-up
make migrate-version

docker compose -f internal/db/docker-compose.yml exec -T postgres \
  psql -U postgres -d cftracker_migration_test -c '\dt'
```

The database should contain `users`, `lists`, `list_items`, and `schema_migrations`.

Roll back one migration and confirm that the version changes from `5` to `4`:

```sh
make migrate direction=down steps=1
make migrate-version
```

All application tables remain, but the practice columns and enum types are removed. This rollback permanently discards practice data. Restore the schema before starting the new API:

```sh
make migrate-up
```

To test a full rollback, remove every application table and then restore the schema:

```sh
make migrate-down

docker compose -f internal/db/docker-compose.yml exec -T postgres \
  psql -U postgres -d cftracker_migration_test -c '\dt'

make migrate-up
```

After `migrate-down`, no application tables should remain. Migration metadata stays in `schema_migrations`, `migration_meta.table_migrations`, and `migration_meta.migration_checksums` so named rollback and migration-integrity checks remain available.

To test a table rollback, restore the schema and select a table:

```sh
make migrate-up
make migrate-down table=lists
make migrate-version
```

The version should be `2`; `users` should remain while `lists` and `list_items` are removed.

Rolling back only `list_items` should leave both parent tables at version `3`:

```sh
make migrate-up
make migrate-down table=list_items
make migrate-version
```

Start the API with test-only configuration. No `.env` file is required because these values are injected into the process:

```sh
make run \
  DATABASE_URL="$DATABASE_URL" \
  JWT_SECRET=test-secret-with-at-least-32-bytes \
  GITHUB_CLIENT_ID=test \
  GITHUB_CLIENT_SECRET=test \
  CORS_ALLOWED_ORIGINS=http://localhost:5173
```

From another terminal, verify that the server responds:

```sh
curl -i http://localhost:8080/health/live
curl -i http://localhost:8080/health/ready
```

Liveness returns `200 {"status":"alive"}` when the API can respond. Readiness returns `200 {"status":"ready"}` when the shared database pool can connect, or `503 {"status":"unavailable"}` when that check fails or exceeds one second. `/` still has no registered route.

## Hosting Health Checks

Both health routes are public and require no bearer token or cookie:

| Platform setting | Path | Behavior |
| --- | --- | --- |
| Liveness / restart probe | `/health/live` | Checks the HTTP process without contacting PostgreSQL. |
| Readiness / traffic-routing probe | `/health/ready` | Uses `PingContext` on the application's shared database pool with a one-second deadline, including pool waits. |

Use a probe timeout of three seconds so the readiness handler can return its `503` before the platform gives up. A starting probe interval is 30 seconds, with three consecutive failures and a ten-second startup grace period. Configure these paths in the hosting platform's health-check settings; creating the HTTP routes alone does not configure traffic routing. If the platform exposes only one health-check path, use `/health/ready` and check whether failure removes traffic, restarts the process, or both. Keep a separate liveness probe independent of database availability where supported.

The Docker image declares a [Docker `HEALTHCHECK`](https://docs.docker.com/reference/dockerfile/#healthcheck) against `/health/ready` with those probe settings. It uses the configured `PORT` (default `8080`). Docker reports container health; automatic traffic removal and restart behavior depend on the hosting platform, and some platforms require their own explicit HTTP probe settings.

Readiness checks database connectivity, not migration state or GitHub/Codeforces availability. Continue applying migrations before starting the API. Health responses do not expose connection strings or database errors.

## API

List items support an optional practice summary and a partial-update PATCH endpoint. The backend stores supplied practice data without fetching Codeforces submissions. See [practice records](PRACTICE_RECORDS.md) for enum values, clearing semantics, duplicate-add behavior, migration compatibility, and examples.

The canonical API prefix is `/api/v1`. GitHub login and callback are public; `/api/v1/user` and `/api/v1/lists` require `Authorization: Bearer <token>`. GitHub routes also have aliases under `/v1/auth/github`. Unversioned application routes are not registered. The frontend appends `/v1` to `VITE_BACKEND_API_URL`, so keep that setting pointed at the `/api` base.

Open the [HTML REST API documentation](api-documentation.html) for endpoint details, request and response examples, authentication, errors, and rate limits. It is self-contained and can be read offline. See also the [HTTP route and payload reference](ARCHITECTURE.md#http-routes-and-contracts), [GitHub login sequence](ARCHITECTURE.md#github-authentication-flow), and [Codeforces ownership sequence](ARCHITECTURE.md#codeforces-ownership-flow).

The [API testing workspace](api-tester.html) supports endpoint presets, editable request bodies, GitHub sign-in, and pasted bearer tokens. It stores settings, tokens, drafts, profiles, and up to 30 responses per backend origin in browser local storage. Clearing a session removes its token, profile, and response history; clearing all local data removes all tester workspaces. API requests can modify the configured backend's data.

Run `python3 backend/serve-api-tester.py` from the repository root, then open `http://localhost:8000/backend/api-tester.html`. This loopback server exposes only the tester assets and documentation, and omits request logs so OAuth codes are not recorded. It does not serve `.env` or source files. Add `http://localhost:8000` to the backend's `CORS_ALLOWED_ORIGINS`. Token paste works with an existing session JWT. For GitHub sign-in, register `http://localhost:8000/callback/auth-gh` in the GitHub OAuth app. The loopback server serves the tester at that callback path too. No backend redirect setting is needed. The tester exchanges the code through the backend with cookies included and removes OAuth parameters from the address bar. No GitHub client secret is handled by the tester.

Run isolated tester-client checks with `node --test backend/tests/unit/api-tester/client.test.mjs` and DOM checks with `node node_modules/vitest/vitest.mjs run --config backend/tests/unit/api-tester/vitest.config.mjs` from the repository root using the Node version in `.nvmrc` and the already installed root development dependencies. These checks use in-memory storage and mocked requests; they do not contact the API, GitHub, or Codeforces.

## Codeforces ownership and handle changes

The database and API expose `cf_handle` (the selected account) and `cf_verified_handle` (the account whose ownership was proved). There is no separate verification boolean. The backend treats the selected account as verified only when both nonempty handles match, ignoring case. Frontend authentication state preserves the verified handle as `cfVerifiedHandle`. Migration `000002_create_users` creates the verified-handle column directly. Existing disposable backend databases using the previous schema must be recreated before applying this revised migration history.

When a previously verified user changes their selected handle, the backend calls Codeforces `user.info` with `checkHistoricHandles=true` using the stored verified handle. If the returned current handle matches the requested handle, both handles are updated and verification is retained. Selecting a different account preserves the old verified handle but makes the selected account unverified; it must pass the token challenge. A failed historical lookup leaves both stored handles unchanged so the request can be retried.

Token ownership checks use `checkHistoricHandles=false` and tokens are bound to the user and selected handle. Database writes compare both previously read handles atomically. A concurrent handle change returns HTTP `409` with `Codeforces handle changed; please retry`, without saving stale verification. No handle version is used.

Pending tokens remain in process memory and expire after one hour. Run a single backend instance until token storage is shared across instances.

## Docker

For production Compose deployment with private PostgreSQL, separate application
credentials, migrations, and manual backups, follow [DEPLOYMENT.md](DEPLOYMENT.md).

Build one environment-neutral image from the `backend` directory:

```sh
docker build -f dockerfile -t cftracker-backend .
```

Keep production configuration outside the repository and image, restrict its file permissions, and inject it when the container starts:

```sh
chmod 600 /secure/path/cftracker.env
docker run -d --restart unless-stopped --stop-timeout=40 \
  --env-file /secure/path/cftracker.env -p 127.0.0.1:8080:8080 cftracker-backend
```

With Docker Compose, use `env_file` to inject the same protected host file:

```yaml
services:
  backend:
    image: cftracker-backend
    restart: unless-stopped
    stop_grace_period: 40s
    env_file:
      - /secure/path/cftracker.env
    ports:
      - "127.0.0.1:8080:8080"
```

When PostgreSQL runs on the host during local Docker development, use `host.docker.internal` in `DATABASE_URL`:

```env
DATABASE_URL=postgres://postgres:postgrespw@host.docker.internal:5432/cftracker?sslmode=disable
```

List ordering and atomic bulk operations are documented in [LIST_OPERATIONS.md](LIST_OPERATIONS.md). Apply migrations through version 9 during a coordinated update with earlier item writers stopped. See [migration flow](MIGRATION_FLOW.md) for the schema changes and [request body limits](USAGE_LIMITS.md#request-bodies) for ordinary and collection-write routes.
