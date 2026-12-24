# Backend routes and request flows

This guide describes the backend as implemented in this checkout: its source paths, every registered HTTP route, data contracts, persistence rules, and the movement of requests between the frontend, API, PostgreSQL, GitHub, and Codeforces. The UML class and sequence diagrams use Mermaid and can be viewed in a Markdown viewer that supports Mermaid.

For configuration and running the service, see [README.md](README.md). For schema deployment and rollback, see [MIGRATION_FLOW.md](MIGRATION_FLOW.md). For verification commands and test database safety, see [TESTING.md](TESTING.md).

For the complete rate-limit design, endpoint policies, timing examples, configuration, and deployment boundaries, see [RATE_LIMITING.md](RATE_LIMITING.md).

For request-body and name limits, transactional storage quotas, complete collection reads, and existing-data handling, see [USAGE_LIMITS.md](USAGE_LIMITS.md).

## Contents

- [Source paths and responsibilities](#source-paths-and-responsibilities)
- [Startup and dependencies](#startup-and-dependencies)
- [HTTP routes and contracts](#http-routes-and-contracts)
- [GitHub authentication flow](#github-authentication-flow)
- [Protected request flow](#protected-request-flow)
- [Codeforces ownership flow](#codeforces-ownership-flow)
- [Handle changes and concurrent requests](#handle-changes-and-concurrent-requests)
- [List and item flow](#list-and-item-flow)
- [Database model](#database-model)
- [Deployment and state lifetime](#deployment-and-state-lifetime)
- [Code navigation and maintenance](#code-navigation-and-maintenance)

## Source paths and responsibilities

Paths in this table are relative to `backend/` unless they start with `../`.

| Path | Responsibility |
| --- | --- |
| [`cmd/api/main.go`](cmd/api/main.go) | Loads configuration, owns the database lifetime, initializes JWT signing, and delegates router assembly and HTTP server lifecycle. |
| [`internal/app/dependencies.go`](internal/app/dependencies.go) | Constructs providers, repositories, handlers, and the shared rate limiter from application configuration. |
| [`internal/app/router.go`](internal/app/router.go) | Assembles request logging, recovery, trusted proxies, CORS, and feature routes. |
| [`configs/configs.go`](configs/configs.go) | Loads environment and optional `.env`, validates required settings, parses CORS origins and provider timeout. |
| [`configs/http_server.go`](configs/http_server.go) | Parses positive HTTP socket and shutdown timeouts with defaults. |
| [`internal/server/server.go`](internal/server/server.go) | Configures `http.Server`, owns TCP listener creation, drains active requests, and force-closes connections if shutdown fails. |
| [`internal/db/db.go`](internal/db/db.go) | Opens PostgreSQL, configures the connection pool, and checks connectivity. |
| [`internal/routes/routes.go`](internal/routes/routes.go) | Registers health and feature route groups; installs authentication and rate limits once on shared groups. |
| [`internal/health/health_handlers.go`](internal/health/health_handlers.go) | HTTP liveness and a database readiness check with a one-second deadline. |
| [`internal/health/health_routes.go`](internal/health/health_routes.go) | Declares the public `/health/live` and `/health/ready` routes. |
| [`internal/middlewares/auth.go`](internal/middlewares/auth.go) | Checks the bearer JWT and stores the verified `int64 userId` in the Gin context. |
| [`internal/middlewares/request_logging.go`](internal/middlewares/request_logging.go) | Logs request paths without query strings and recovers panics without dumping requests or secret-bearing values. |
| [`internal/middlewares/rate_limit.go`](internal/middlewares/rate_limit.go) | Applies shared per-user general/write budgets and per-IP authentication budgets; chooses the callback budget from the registered route name. |
| [`internal/ratelimit/limiter.go`](internal/ratelimit/limiter.go) | Synchronized token buckets, Codeforces cooldown, bounded storage, idle cleanup, and `429` responses. |
| [`internal/utils/jwt.go`](internal/utils/jwt.go) | Signs and verifies HS256 JWTs. |
| [`internal/auth/auth_routes.go`](internal/auth/auth_routes.go) | Public GitHub login and callback routes, including compatibility aliases. |
| [`internal/auth/auth_handlers.go`](internal/auth/auth_handlers.go) | OAuth state cookie, GitHub login, user creation/profile refresh, JWT response. |
| [`internal/auth/auth_configs.go`](internal/auth/auth_configs.go) | GitHub OAuth configuration and `user:email` scope. |
| [`internal/auth/github_provider.go`](internal/auth/github_provider.go) | Exchanges the code and fetches GitHub `/user` through a bounded HTTP request. |
| [`internal/users/users_routes.go`](internal/users/users_routes.go) | Protected profile and Codeforces routes. |
| [`internal/users/users_handler.go`](internal/users/users_handler.go) | Profile lookup, handle selection, challenge generation, verification, and HTTP error mapping. |
| [`internal/users/users_model.go`](internal/users/users_model.go) | User JSON model and verification derived from the two handles. |
| [`internal/users/users_repository.go`](internal/users/users_repository.go) | User SQL and conditional Codeforces writes. Also exposes internal admin/list-all methods without HTTP routes. |
| [`internal/users/users_cfverification.go`](internal/users/users_cfverification.go) | Mutex-protected, expiring in-memory challenge store. |
| [`internal/users/codeforces_provider.go`](internal/users/codeforces_provider.go) | Codeforces `user.info`, historical handle resolution, and reading `firstName` for proof. |
| [`internal/lists/lists_routes.go`](internal/lists/lists_routes.go) | Protected list and item routes. |
| [`internal/lists/lists_handler.go`](internal/lists/lists_handler.go) | HTTP validation, authenticated owner ID, response shapes, and repository error mapping. |
| [`internal/lists/lists_repository.go`](internal/lists/lists_repository.go) | List SQL, always scoped to the authenticated owner. |
| [`internal/lists/items/list_items_repository.go`](internal/lists/items/list_items_repository.go) | Item SQL with list ownership checks; contains an internal reorder method with no registered route. |
| [`internal/lists/lists_model.go`](internal/lists/lists_model.go), [`internal/lists/items/list_items_model.go`](internal/lists/items/list_items_model.go) | List and item response models. |
| [`migrations/`](migrations/) | Versioned application schema and migration metadata. |
| [`cmd/migration-check/main.go`](cmd/migration-check/main.go), [`cmd/migration-target/main.go`](cmd/migration-target/main.go) | Migration checksum validation and table rollback target lookup. |
| [`Makefile`](Makefile), [`scripts/`](scripts/) | Build, tests, migration commands, and schema comparison. |
| [`tests/unit/`](tests/unit/), [`tests/integration/`](tests/integration/) | Unit suites, PostgreSQL integration suites, and migration lifecycle checks. |
| [`tests/support/`](tests/support/) | Test-only HTTP, provider, and disposable PostgreSQL helpers. |
| [`dockerfile`](dockerfile), [`.env.example`](.env.example) | Container build and configuration template. |
| [`../src/data/queries/baseQuery.ts`](../src/data/queries/baseQuery.ts) | Frontend API base URL, credentialed requests, and bearer header. |
| [`../src/data/queries/userQuery.ts`](../src/data/queries/userQuery.ts), [`../src/hooks/useUser.ts`](../src/hooks/useUser.ts) | Frontend callback request, response conversion, and authentication state. |
| [`../src/data/queries/listQuery.ts`](../src/data/queries/listQuery.ts) | Frontend list requests, response conversion, cache invalidation, and item sorting. |

## Startup and dependencies

The entry point owns configuration, database cleanup, and the server lifecycle. It delegates request setup to `app.NewRouter(config, database)`:

1. Load configuration. Existing process environment takes precedence over `.env`; invalid required settings stop startup. `CORS_ALLOWED_ORIGINS` must yield at least one valid HTTP/HTTPS origin; an empty or entirely invalid list returns a clear configuration error before database initialization or CORS middleware construction.
2. Initialize the JWT signing secret.
3. Open PostgreSQL and ping it with a five-second deadline. The pool allows up to ten open and five idle connections. Failure stops startup.
4. In the application package, construct one shared rate-limit service from configuration, then the shared provider HTTP client and GitHub/Codeforces providers using `EXTERNAL_API_TIMEOUT` (default ten seconds).
5. Construct repositories from the database connection, then handlers from their repository/provider interfaces. Create one Codeforces token store for this process. Inject the shared limiter into the user API and route dependencies.
6. Create Gin with explicit query-free request logging and panic recovery, configure trusted proxies (none by default), install CORS, and register all routes. Protected routes authenticate before applying per-user limits; public authentication routes apply per-IP limits. Health routes are exempt. See [request logging](LOGGING.md) for application and proxy filtering.
7. Create an explicit `http.Server` with configured header/read/write/idle timeouts and listen on `:<PORT>` (default `8080`). The API listener is HTTP; a hosting reverse proxy can terminate TLS. `main` registers SIGTERM/SIGINT cancellation and waits for the server lifecycle before dependency cleanup.

Startup does **not** apply migrations or verify that the schema is current. Run the migration deployment step before starting the API.

### UML dependency diagram

The handler-to-interface arrows show the injected boundaries. Concrete repositories share one `sql.DB` pool; providers share an HTTP client. Repository names are qualified here to distinguish the three Go types named `Repository`.

```mermaid
classDiagram
    class Main {
        main()
    }
    class ApplicationSetup {
        NewRouter()
    }
    class GinRouter
    class HTTPServer
    class ServerLifecycle
    class AuthenticateMiddleware
    class RateLimitMiddleware
    class RateLimitService
    class JWTUtilities
    class AuthHandler
    class UserAPI
    class ListAPI
    class HealthAPI {
        Live()
        Ready()
    }
    class DatabasePinger {
        <<interface>>
        PingContext()
    }
    class AuthUserRepository {
        <<interface>>
        FindByGitHubID()
        Save()
        Update()
    }
    class UserRepository {
        <<interface>>
        FindByID()
        UpdateCFHandle()
        UpdateCFVerifiedHandle()
    }
    class ListRepository {
        <<interface>>
        Create()
        UpdateName()
        Delete()
        GetById()
        GetAllListByUserId()
    }
    class ListItemRepository {
        <<interface>>
        Create()
        Delete()
        GetItems()
    }
    class GitHubProvider {
        <<interface>>
        AuthorizationURL()
        Authenticate()
    }
    class CodeforcesProvider {
        <<interface>>
        GetCurrentHandle()
        GetVerificationValue()
    }
    Main --> ApplicationSetup : configuration and database
    ApplicationSetup --> GinRouter : constructs
    Main --> HTTPServer : configures socket timeouts
    Main --> ServerLifecycle : signal cancellation
    HTTPServer --> GinRouter : handler
    ServerLifecycle --> HTTPServer : serves and drains
    Main --> SQLDB : opens pool
    ApplicationSetup --> VerificationTokenStore : creates
    ApplicationSetup --> RateLimitService : creates shared service
    GinRouter --> AuthenticateMiddleware : protected routes
    GinRouter --> RateLimitMiddleware : user budgets and auth IP budgets
    RateLimitMiddleware --> RateLimitService
    AuthenticateMiddleware --> JWTUtilities : verifies JWT
    GinRouter --> AuthHandler : public routes
    GinRouter --> UserAPI : user routes
    GinRouter --> ListAPI : list routes
    GinRouter --> HealthAPI : public health probes
    HealthAPI --> DatabasePinger : readiness only
    DatabasePinger <|.. SQLDB
    AuthHandler --> JWTUtilities : signs JWT
    AuthHandler --> AuthUserRepository
    AuthHandler --> GitHubProvider
    UserAPI --> UserRepository
    UserAPI --> CodeforcesProvider
    UserAPI --> VerificationTokenStore
    UserAPI --> RateLimitService : before Codeforces calls
    ListAPI --> ListRepository
    ListAPI --> ListItemRepository
    AuthUserRepository <|.. UsersSQLRepository
    UserRepository <|.. UsersSQLRepository
    ListRepository <|.. ListsSQLRepository
    ListItemRepository <|.. ItemsSQLRepository
    GitHubProvider <|.. GitHubClient
    CodeforcesProvider <|.. CodeforcesClient
    UsersSQLRepository --> SQLDB
    ListsSQLRepository --> SQLDB
    ItemsSQLRepository --> SQLDB
    GitHubClient --> ProviderHTTPClient
    CodeforcesClient --> ProviderHTTPClient
```

## HTTP routes and contracts

The canonical application prefix is `/api/v1`. Only the two GitHub routes also have aliases under `/v1` instead of that prefix. `/user/...` and `/lists/...` without `/api/v1` are not registered. `/` returns `404`. Public health probes live under `/health`.

Protected requests require `Authorization: Bearer <JWT>`. Send `Content-Type: application/json` with JSON bodies. Errors from application handlers use `{"error":"message"}`; success messages use `{"message":"message"}`. Gin's default unregistered-route response and middleware responses such as CORS rejection do not necessarily use this JSON envelope.

Application rate-limit rejection returns `429` with `Retry-After` and the JSON error envelope. Authenticated routes share general and write allowances by user ID; login/callback aliases share their respective IP allowances. Verification and historical handle lookups share a per-user Codeforces cooldown checked immediately before the provider call. Health probes are exempt. See [rate limits](README.md#rate-limits) for defaults, configuration, and single-process limitations.

### Public health routes

| Method and path | Success | Failure |
| --- | --- | --- |
| `GET /health/live` | `200 {"status":"alive"}`; no database access. | Process/network failures prevent a response. |
| `GET /health/ready` | `200 {"status":"ready"}` after the shared database pool responds to `PingContext`. | `503 {"status":"unavailable"}` on database failure, cancellation, or a one-second deadline, including pool waits. |

Neither route requires authentication. Both disable caching with `Cache-Control: no-store`. Readiness inherits request cancellation and any earlier request deadline. It checks connectivity, not migration state or external providers. The Docker health check uses readiness; configure the hosting platform's liveness and readiness probes as described in [README.md](README.md#hosting-health-checks).

### Public authentication routes

| Method and path | Input | Success | Failure |
| --- | --- | --- | --- |
| `GET /api/v1/auth/github/login` | Origin/Referer supplies the frontend origin; exact origin must be allowlisted. Optional `validate_only=true` checks it without starting OAuth. | Validation: `200 {"status":"ready"}`, no cookie/redirect. Normal navigation: `307` to GitHub and sets the OAuth state cookie. | `400` invalid/missing frontend origin; `500` if state generation fails on normal navigation. |
| `GET /api/v1/auth/github/callback` | Query `code` and `state`; matching state cookie. | `200 {"user": User, "token": "JWT"}` | `400` invalid/missing state; `500` token exchange, user fetch/decode, persistence, or JWT generation failure; `502` rejected GitHub user response. |

Aliases: `GET /v1/auth/github/login` and `GET /v1/auth/github/callback` have identical behavior.

The frontend validates login before leaving the page, surfacing API failures or
a fallback for unreadable CORS/network failures. It then navigates to the normal
login URL so cookie creation remains a top-level browser operation. Both requests
use the login rate-limit budget. Login responses disable caching. See the
[login configuration](README.md#configuration) for deployment ordering.

### Protected user routes

All four routes can return `401 {"error":"Unauthorized"}` before the handler runs, `404 {"error":"User not found"}` when the database user is absent, or `500 {"error":"Failed to load user"}` when a user read fails.

| Method and path | Input | Success | Additional failures |
| --- | --- | --- | --- |
| `GET /api/v1/user/profile` | None | `200 {"user": User}` | No additional handler-specific errors. |
| `PUT /api/v1/user/cfhandle` | `{"cf_handle":"tourist"}` | `200 {"message":"CF Handle updated"}` | `400` invalid body/handle; `409` stale handles; `500` database write; provider errors below. |
| `GET /api/v1/user/cfverification-token` | None; selected handle is read from the database. | `200 {"token":"9-character challenge"}` | `400` already verified; `500` token generation failure. |
| `POST /api/v1/user/verify-cftoken` | None; reads the challenge and selected handle server-side. | `200 {"message":"User verified"}` | `400` already verified or invalid/expired/missing token; `409` stale handles; `500` database write; provider errors below. |

Handle input is required, limited to 255 characters by binding validation, then trimmed; whitespace-only values and semicolons are rejected. With no stored proof, selecting a handle does not call Codeforces or establish that the account exists. The challenge endpoint currently does not reject an empty selected handle; clients should select a handle first.

Codeforces provider errors map to these responses on either historical lookup or ownership verification:

| Condition detected by the provider | HTTP status and message |
| --- | --- |
| Request construction failed | `500`, `Failed to make request object` |
| Transport failure or timeout | `500`, `Failed to make request to CF` |
| HTTP response other than `200` | `502`, `Codeforces request failed` |
| Invalid JSON, non-OK API status, invalid result count/handle, or mismatched handle during proof | `502`, `Error parsing CF response` |
| Successful OK payload with an empty result array | `400`, `Codeforces user not found` |

These mappings describe backend behavior; a nonexistent account may produce a different mapping depending on the upstream response format.

### Protected list routes

Every route requires a JWT. For list-specific operations, a missing list and a list owned by someone else both return `404 {"error":"List does not exist"}`. Practice PATCH instead uses `404 {"error":"Item does not exist"}` for all missing/inaccessible item or list cases. Database failures return `500` with an operation-specific message. Invalid numeric `listId` parameters return `400 {"error":"Invalid list Id"}`.

| Method and path | Input | Success |
| --- | --- | --- |
| `GET /api/v1/lists` | None | `200 {"message":"Lists fetched successfully", "lists": List[]}` |
| `POST /api/v1/lists` | `{"name":"Practice"}` | `201 {"message":"List created", "list": List}` |
| `GET /api/v1/lists/:listId` | List ID | `200 {"message":"List fetched successfully", "list": List, "items": ListItem[]}` |
| `PUT /api/v1/lists/:listId` | `{"name":"Updated name"}` | `200 {"message":"List name updated"}` |
| `DELETE /api/v1/lists/:listId` | List ID | `200 {"message":"List deleted"}` |
| `POST /api/v1/lists/:listId/items` | `{"items":[{"problem_id":"1900A"}]}` | `200` with added records, duplicate IDs, new positions (all positions after rebalance), and rebalance flag |
| `PATCH /api/v1/lists/:listId/item/:itemId` | Supplied practice fields; `null` clears | `200 {"message":"Item updated", "item": ListItem}` |
| `POST /api/v1/lists/:listId/items/remove` | `{"problem_ids":["1900A"]}` | `200` with removed/absent IDs and empty `order` |

Names are required and trimmed; empty names and names longer than 100 Unicode characters return `400 {"error":"Invalid format"}`. Adding items requires an array of 1–1,000 records with nonempty trimmed problem IDs (maximum 100 Unicode code points). The backend assigns positions; supplied position properties are rejected. The middleware enforces [request body caps](USAGE_LIMITS.md#request-bodies) before JSON decoding and returns `413` for oversized bodies. URL-encode problem IDs when constructing item paths.

Bulk addition skips duplicate problems individually and retains successful insertions, returning duplicate occurrences in `duplicate_problem_ids`. It does not pre-query existing problems. Before any insertion, the locked stored item count plus the complete input length must fit capacity, without discounting duplicates. Otherwise the entire request returns `409`. Admitted batches increment the counter only by rows actually inserted; other failures still roll back the operation. Duplicate list names still produce generic `500` failures below quota. New list items exceeding quota return `409`. Removing an absent item from an existing owned list succeeds. Accounts can hold at most 20 lists, each with at most 1,000 items. Transactional parent-row locks serialize quota checks; account list creation uses a bounded count, while item creation reads the internal `lists.item_count` added by migration 7. Repository additions/removals update that counter in the same transaction as their actual item changes, without triggers. The counter is not part of the list JSON model. Names contain 1–100 Unicode characters after trimming. Reads return full names and complete collections without read-time limits. Collection sizes rely on write-time quotas; existing data and direct SQL/imports must satisfy those invariants and maintain the stored item count. See [usage limits](USAGE_LIMITS.md). Group moves to a shared destination are supported; there is no pagination, problem metadata lookup, or Codeforces ownership requirement for using lists. List IDs are parsed as signed 64-bit integers; zero/negative IDs normally reach the repository and produce `404`.

Add and item PATCH accept nullable `status`, `help_used`, `solved_on`, `time_spent` (active seconds), `notes`, and `difficulty`. Item PATCH builds assignments for supplied fields and explicitly updates `updated_at`. List item responses include the saved `my_rating` via a join on account and problem ID. See [practice records](PRACTICE_RECORDS.md) for validation and storage.

### Protected problem routes

`PUT /api/v1/problems/:problemId/rating` sets or clears the authenticated account's personal rating for a problem. Send `{"my_rating":1800}` to set it or `{"my_rating":null}` to clear it. The route returns `204` on success and works independently of list membership. See [personal problem ratings](PRACTICE_RECORDS.md#personal-problem-rating).

### JSON models

`User` in callback and profile responses:

```json
{
  "id": 7,
  "github_id": 42,
  "github_username": "octocat",
  "email": "user@example.test",
  "avatar_url": "https://example.test/avatar.png",
  "cf_handle": "tourist",
  "cf_verified_handle": "tourist",
  "admin": false
}
```

There is no `cf_verified` field. A new account has empty Codeforces handles. The API does not expose the user's database timestamps. GitHub's `/user` email may be empty; the provider does not make a separate `/user/emails` request. The frontend converts snake_case fields to camelCase, including `cfVerifiedHandle`, and stores the returned JWT as `jwtToken` in authentication state.

`List` and `ListItem`:

```json
{
  "list": {"id": 12, "user_id": 7, "name": "Practice", "created_at": "2026-10-09T12:00:00Z"},
  "item": {"list_id": 12, "problem_id": "1900A", "position": 0, "created_at": "2026-10-09T12:01:00Z", "updated_at": "2026-10-09T12:01:00Z", "status": null, "help_used": null, "solved_on": null, "time_spent": null, "notes": null, "difficulty": null, "my_rating": null}
}
```

This example shows the two model shapes together, not a single endpoint response. Empty collections are `[]`. List collections are ordered by ID; item collections by position, creation timestamp, then problem ID. The current frontend also sorts items by those item fields and ignores additive practice fields.

## GitHub authentication flow

The callback URL is derived per request from Origin (or Referer when Origin is absent) plus `/callback/auth-gh`, requiring an exact origin in `CORS_ALLOWED_ORIGINS`. GitHub redirects directly to that frontend, which forwards code/state to `/api/v1/auth/github/callback` using a credentialed request. The existing state validation and JSON session response remain. The provider uses a per-request copy of the OAuth configuration for authorization and token exchange. Register frontend callback URLs in GitHub as well; there is no redirect environment variable or alternate-domain parameter.

```mermaid
sequenceDiagram
    actor User
    participant Browser as Browser / frontend
    participant Auth as AuthHandler
    participant GitHub as GitHub OAuth / API
    participant Repo as Users repository
    participant DB as PostgreSQL
    User->>Browser: Choose GitHub login
    Browser->>Auth: GET /api/v1/auth/github/login
    Auth-->>Browser: Set HttpOnly state cookie; 307 to GitHub
    Browser->>GitHub: Authorize with state and redirect URI
    GitHub-->>Browser: Redirect directly to allowlisted frontend callback with code and state
    Browser->>Auth: GET /api/v1/auth/github/callback?code=...&state=... plus cookie
    Auth->>Auth: Compare state in constant time
    alt State absent or mismatched
        Auth-->>Browser: 400 Invalid GitHub OAuth state
    else State valid
        Auth->>Auth: Clear state cookie
        Auth->>GitHub: Exchange code for GitHub access token
        GitHub-->>Auth: Access token
        Auth->>GitHub: GET /user with access token
        GitHub-->>Auth: GitHub ID, login, email, avatar
        Auth->>Repo: FindByGitHubID
        Repo->>DB: SELECT user by github_id
        DB-->>Repo: User or no row
        Repo-->>Auth: Lookup result
        alt First login
            Auth->>Repo: Save new user
            Repo->>DB: INSERT user, RETURNING id
        else Existing user
            Auth->>Repo: Update GitHub profile fields
            Repo->>DB: UPDATE username, email, avatar only
        end
        DB-->>Repo: Saved user ID
        Repo-->>Auth: Success
        Auth->>Auth: Sign HS256 JWT with configured lifetime (default seven days)
        Auth-->>Browser: 200 user and JWT
        Browser->>Browser: Convert fields; store authentication state and JWT
    end
```

The state cookie lasts ten minutes. It uses `HttpOnly` and path `/`; HTTPS requests (including `X-Forwarded-Proto: https`) use `Secure` and `SameSite=None`, while HTTP uses `SameSite=Lax`. A new login replaces the pending state for that browser. A valid state is consumed before contacting GitHub, so a later failure requires starting login again. The GitHub access token is used by the provider and is not saved in the application database or returned to the frontend.

The app JWT contains `email`, `userId`, and an expiry controlled by `JWT_TTL` (default `168h`, seven days). New tokens carry a `kid` header chosen uniformly at random from `JWT_ACTIVE_KEY_IDS`, a nonempty JSON array of unique IDs; `JWT_KEYS` supplies the signing and retained verification keys. Every active ID must exist in that map. Verification selects the key directly by `kid`, including retained keys outside the active list. Without rotation settings, `JWT_SECRET` supplies the `default` key. Tokens without `kid` are accepted only while `JWT_SECRET` is retained. Unknown or malformed IDs never fall back to a different key. Configuration is validated and copied into the signer before serving requests. HS256 and an unexpired `exp` are required. See [key rotation](README.md#jwt-signing-key-rotation) for migration and retirement steps.

Existing tokens retain the expiry set when they were issued. Protected handlers derive identity from the signed `userId`, not from user IDs supplied in a request body. Existing-user login updates only GitHub profile fields and preserves Codeforces handles and admin status. There are no refresh-token, server-side logout, or per-session revocation routes; frontend logout removes its local session. A token remains usable until expiry or removal/replacement of its verification key.

## Protected request flow

```mermaid
sequenceDiagram
    participant Client
    participant Gin as Gin / CORS
    participant Auth as Authenticate middleware
    participant Handler
    participant Repo as Repository
    participant DB as PostgreSQL
    Client->>Gin: Request with Authorization Bearer JWT
    Gin->>Auth: Allowed request to a protected route
    Auth->>Auth: Verify HS256 signature, expiry, integer userId
    alt Missing or invalid bearer token
        Auth-->>Client: 401 Unauthorized; abort handler
    else Valid token
        Auth->>Handler: Continue with context.userId
        Handler->>Handler: Validate route parameters and JSON
    Handler->>Repo: Operation with request context and authenticated identity
    Repo->>Repo: Derive DATABASE_TIMEOUT budget; defer cancel
    Repo->>DB: Context-aware SQL with ownership or stale-state guards
        DB-->>Repo: Rows or error
        Repo-->>Handler: Model or domain error
        Handler-->>Client: JSON success or mapped error
    end
```

CORS applies globally. It allows configured browser origins and credentials, including the `Authorization` header. Requests without an `Origin` header can still be sent by direct API clients; CORS is not authentication. Providers receive the request context and add their own timeout. Every application repository method also receives that request context and derives a `DATABASE_TIMEOUT` budget (default five seconds). SQL uses `QueryContext`, `QueryRowContext`, `ExecContext`, and `BeginTx`, including transaction queries. Pool acquisition, SQL execution, row iteration, and multi-query operations share the operation's budget. A canceled request or earlier parent deadline stops database work sooner. `GetItems` delegates to `GetListItems`, which owns their shared budget. Migration commands run separately and are outside this HTTP cancellation policy.

The database timeout applies per repository operation, not to the entire request. A route with multiple database operations or external provider calls can take longer overall. Existing error mapping returns operation-specific HTTP `500` responses for database timeouts; cancellation may leave no connected client to receive a response. A failed/canceled transaction is rolled back. For writes, a network failure near completion can leave the client uncertain whether a commit succeeded; a timeout response is not a guarantee that every write was undone. See [README.md](README.md#configuration) for configuration and tuning guidance.

## Codeforces ownership flow

The selected account is `cf_handle`; ownership proof is stored as `cf_verified_handle`. `User.IsCFVerified()` is true only when the selected handle is nonempty and equals the verified handle ignoring case. The boolean is computed when needed and is neither persisted nor included in JSON.

| Selected handle | Verified handle | Meaning |
| --- | --- | --- |
| Empty | Empty | No selected account or proof. |
| `Petr` | Empty | Selected account needs verification. |
| `tourist` | `Tourist` | Selected account is verified; case does not matter. |
| `Petr` | `tourist` | Old ownership proof remains; selected account is unverified. |

```mermaid
sequenceDiagram
    actor User
    participant Client
    participant API as User API
    participant DB as PostgreSQL via users repository
    participant Tokens as In-memory token store
    participant CF as Codeforces
    Client->>API: PUT /api/v1/user/cfhandle with selected handle
    API->>DB: Read user; conditionally save selected handle
    DB-->>API: Success
    API-->>Client: 200 CF Handle updated
    Client->>API: GET /api/v1/user/cfverification-token
    API->>DB: Read selected and verified handles
    DB-->>API: Unverified user
    API->>Tokens: Get token for user ID and lowercase handle
    alt No unexpired token
        API->>Tokens: Store new nine-character token for one hour
    end
    Tokens-->>API: Challenge token
    API-->>Client: 200 token
    Client-->>User: Ask user to set Codeforces firstName to token
    User->>CF: Update Settings / Social / First name
    Client->>API: POST /api/v1/user/verify-cftoken
    API->>DB: Read current selected and verified handles
    DB-->>API: User snapshot
    API->>CF: user.info selected handle, checkHistoricHandles=false
    CF-->>API: Handle and firstName
    API->>Tokens: Get unexpired token for snapshot user and handle
    Tokens-->>API: Stored token or missing
    alt Missing, expired, or firstName differs
        API-->>Client: 400 Invalid token
    else Token matches
        API->>DB: Set verified handle if both snapshot handles still match
        alt Snapshot no longer matches
            DB-->>API: No row updated
            API-->>Client: 409 Codeforces handle changed; please retry
        else Conditional update succeeds
            DB-->>API: Updated user
            API->>Tokens: Delete token for this user and handle
            API-->>Client: 200 User verified
        end
    end
```

This sequence shows first-time verification. Already verified users receive `400` from either challenge endpoint. The provider also checks that the returned current handle equals the selected handle ignoring case; historic aliases are deliberately disabled for this ownership challenge. The stored token is compared with Codeforces `firstName` exactly. A profile read after success returns the updated verified handle; the mutation response itself contains only a message.

Tokens are keyed by both user ID and lowercase handle, so another user's token or another selected handle does not supply proof. Repeated token requests reuse an unexpired token. Expiration is checked on access, with no background cleanup worker. Changing handles does not delete old tokens, but those tokens cannot verify a different selected handle.

## Handle changes and concurrent requests

A user can change the selected handle without discarding their previous ownership proof. When the requested handle differs from a nonempty stored verified handle, the API resolves the verified account's current handle using history. This detects a renamed CF account.

```mermaid
sequenceDiagram
    participant Client
    participant API as User API
    participant CF as Codeforces
    participant DB as PostgreSQL via users repository
    Client->>API: PUT /api/v1/user/cfhandle with requested handle
    API->>DB: Read selected and verified handle snapshot
    DB-->>API: User snapshot
    alt Verified handle exists and differs from requested handle
        API->>CF: user.info stored verified handle, checkHistoricHandles=true
        alt Provider lookup fails
            CF-->>API: Error
            API-->>Client: Mapped error; no database write
        else Lookup succeeds
            CF-->>API: Current canonical handle
            alt Canonical handle equals requested handle ignoring case
                API->>API: Set selected and verified handles to canonical handle
            else Requested handle is a different account
                API->>API: Set selected handle; preserve old verified handle
            end
        end
    else No proof or requested handle already matches proof
        API->>API: Set selected handle; preserve verified handle
    end
    opt Validation and any required lookup succeeded
        API->>DB: UPDATE only if both old handles still match
        alt Concurrent change made snapshot stale
            DB-->>API: No row updated
            API-->>Client: 409 Codeforces handle changed; please retry
        else Write succeeds
            DB-->>API: Updated user
            API-->>Client: 200 CF Handle updated
        end
    end
```

Both handle selection and successful challenge verification use a single conditional SQL update. Its predicates include user ID, the previously read selected handle (`COALESCE(cf_handle, '')`), and the previously read verified handle. These SQL comparisons are exact; logical ownership comparisons in Go ignore case. If a concurrent request changes either stored handle before the write, the update matches no row and maps to `409`. The client should reload the profile and retry against current state. There is no version column, and the check compares current values rather than recording every intermediate change.

Selecting a different account requires a new token challenge. Selecting the same verified handle (ignoring case) skips the historical lookup. Historical lookup only occurs during a qualifying handle-change request; there is no scheduled job that discovers renamed accounts automatically. Failed lookups preserve both stored handles. The backend uses Codeforces handle history as the basis for retaining proof; it does not store a separate immutable Codeforces account ID.

## List and item flow

List operations do not call GitHub or Codeforces. JWT authentication identifies the owner, handlers validate input, and repository SQL enforces ownership again.

```mermaid
sequenceDiagram
    participant Client
    participant Auth as JWT middleware
    participant API as List API
    participant Lists as Lists repository
    participant Items as Items repository
    participant DB as PostgreSQL
    Client->>Auth: POST /api/v1/lists/12/items with items array
    Auth->>API: Authenticated userId
    API->>API: Parse listId; validate records
    API->>Items: BulkAdd(userId, listId, items)
    Items->>DB: Begin transaction; lock owned list and read stored item count
    Items->>Items: Reject if stored count plus full input length exceeds quota
    Items->>DB: Read optional anchor bounds
    Items->>DB: Allocate ranks; insert with primary-key ON CONFLICT DO NOTHING
    Items->>DB: Increase count by actual insertions; rescale if needed; commit
    Items-->>API: Added records, duplicate IDs, order, rebalance flag
    API-->>Client: 200 bulk result
    Client->>Auth: GET /api/v1/lists/12
    Auth->>API: Authenticated userId
    API->>Lists: GetById(userId, 12)
    Lists->>DB: SELECT list WHERE id=12 AND user_id=userId
    DB-->>Lists: Owned list
    Lists-->>API: List
    API->>Items: GetItems(userId, 12)
    Items->>DB: LEFT JOIN lists and items with owner predicate
    DB-->>Items: Item rows, or owned empty-list row
    Items-->>API: Items array
    API-->>Client: 200 list, items, and message
```

List rename/delete/read predicates include both `id` and `user_id`; fetching all lists filters by `user_id`. Item insertion/deletion locks the owned list; practice updates join the owning list; item reads use an owner-scoped left join so an empty owned list returns `[]` while an inaccessible list returns `404`. Deleting a list cascades to its items and practice summaries in PostgreSQL.

The list-with-items response uses two separate reads, not a transaction or a guaranteed consistent snapshot. Item positions are backend-assigned sparse BIGINT values with a deferred per-list unique constraint. List item/order mutations lock the owned list and execute atomically. Group moves and bulk add/removal are exposed through collection routes; see [list operations](LIST_OPERATIONS.md). Frontend mutations invalidate the relevant RTK Query cache tags, causing active queries to refresh.

## Database model

### UML data model

The classes below represent database tables. Lists and personal ratings belong to users. List items belong to lists. These foreign keys use `ON DELETE CASCADE`.

```mermaid
classDiagram
    class Users {
        serial id PK
        bigint github_id UNIQUE
        varchar github_username
        varchar email
        varchar avatar_url
        varchar cf_handle
        varchar cf_verified_handle
        boolean admin
        timestamptz created_at
        timestamptz updated_at
    }
    class Lists {
        serial id PK
        int user_id FK
        text name
        timestamp created_at
        timestamp updated_at
    }
    class ListItems {
        int list_id PK_FK
        varchar problem_id PK
        bigint position
        timestamp created_at
        timestamp updated_at
        practice_status status
        practice_help help_used
        timestamptz solved_on
        int time_spent
        text notes
        practice_difficulty difficulty
    }
    class UserProblemRatings {
        int user_id PK_FK
        varchar problem_id PK
        smallint rating
    }
    Users "1" --> "0..*" Lists : owns
    Lists "1" --> "0..*" ListItems : contains
    Users "1" --> "0..*" UserProblemRatings : rates
```

| Migration | Result |
| --- | --- |
| `000001_add_migration_checksums` | Migration metadata schema/functions and checksum tracking. |
| `000002_create_users` | Users, unique GitHub ID, verified-handle default `''`, and automatic user `updated_at` trigger. |
| `000003_create_lists` | User-owned lists; unique `(user_id, name)`; cascading user foreign key. |
| `000004_create_list_items` | Composite primary key `(list_id, problem_id)`; cascading list foreign key. |
| `000005_add_list_item_practice` | Nullable list-specific practice fields and enums. |
| `000006_create_user_problem_ratings` | Personal problem ratings keyed by account and problem. |
| `000007_sparse_list_order` | Sparse item positions and position constraints. |
| `000008_add_list_item_count` | Stored item counters with a backfill. |
| `000009_rename_practice_difficulty` | Renames `difficult` to `hard`. |

The expected current application migration version is `9`. Migration state is tracked in `schema_migrations`; table rollback targets and file checksums are in `migration_meta`. List and item timestamps have defaults but no automatic update trigger; practice updates explicitly maintain the item's `updated_at` in SQL. User updates do have a timestamp trigger. There is no problems table, stored provider access token, persisted challenge token, or persisted verification boolean.

The verified-handle schema is folded into migration 2 for the explicitly disposable backend database. A database created from the previous migration history needs the separately agreed recreation procedure; do not apply that assumption to the main application database or to future production data. Once this history is deployed/shared, follow the immutable migration workflow described in [MIGRATION_FLOW.md](MIGRATION_FLOW.md).

## Deployment and state lifetime

The intended hosting request path is browser/frontend → HTTPS reverse proxy → one Go API process → PostgreSQL or external provider. The reverse proxy is deployment infrastructure, not code provided by this backend.

| State or dependency | Location / lifetime | Operational consequence |
| --- | --- | --- |
| Users, ownership proof, lists, items | PostgreSQL | Survives API restart; requires the migrated schema and persistent database storage. |
| Pending CF challenges | API process memory, one-hour validity | Restart loses pending challenges; request a new token afterward. Use shared storage before running multiple API instances. |
| Rate-limit allowances | API process memory, at most 10,000 identity/policy entries | Restart resets allowances. Idle cleanup runs on traffic. Multiple API instances require shared enforcement; see [rate-limit configuration](README.md#rate-limits). |
| OAuth state | Browser HttpOnly cookie, ten minutes | Callback requires the same browser cookie. Cross-origin requests include credentials; browser cookie policies still apply. |
| App JWT | Returned to client, expiry set by `JWT_TTL` (default seven days) | Retained keys preserve sessions across rotation. Expiry or key removal requires login again. |
| JWT and GitHub secrets | Injected process environment or local `.env` | Required at startup; keep production configuration outside the image/repository. |
| Provider calls | Outbound HTTPS to GitHub and Codeforces | Require network egress, CA certificates, and the configured timeout. |
| PostgreSQL pool | Per-process `sql.DB` | At most ten open connections per API process; application repository operations inherit request cancellation and a five-second default timeout, including pool waits. |

For deployment, apply migrations separately, inject the README's required environment variables, set `VITE_BACKEND_API_URL` to the reachable `/api` prefix (the frontend appends `/v1`), configure the exact frontend CORS origin, and register the frontend callback URL in GitHub OAuth settings. Forward `X-Forwarded-Proto: https` from the HTTPS proxy for secure OAuth cookies. The proxy should control that forwarded header. The container exposes port 8080 by default; changing `PORT` also requires matching hosting port configuration.

`gin.New()` uses explicit access logging and recovery middleware and is served by an explicit `http.Server`. Logs exclude query strings and raw request/panic dumps; see [logging configuration](LOGGING.md). Header/read/write/idle defaults are 5s/10s/30s/60s. On SIGTERM or SIGINT, `Shutdown` stops accepting connections and drains active requests with a fresh 30-second default budget; the signal does not immediately cancel active request contexts. `main` waits before closing PostgreSQL. If draining fails or expires, the server closes remaining connections and reports a failure. Unexpected listener/serving errors are reported after server cleanup. See [HTTP lifecycle configuration](README.md#http-server-lifecycle) and ensure the hosting termination grace period leaves additional cleanup time.

The service currently has no refresh/revocation API or background worker. This guide does not provision hosting infrastructure. HTTP socket deadlines are separate from handler cancellation, database/provider budgets, and proxy limits.

## Code navigation and maintenance

To trace a route, start in its `*_routes.go`, follow the handler, then its injected repository/provider interface. Repository implementations contain the SQL and domain errors; handler helpers map those errors to HTTP responses. Providers contain external URLs, response decoding, and timeout handling. `cmd/api/main.go` shows which concrete implementations are wired together.

For changes, update the route contract and relevant sequence here, implementation tests alongside the affected package, and integration tests when SQL or ownership behavior changes. Unit suites mock repository/provider boundaries; integration suites exercise real PostgreSQL and complete routed workflows with controlled providers. Use [TESTING.md](TESTING.md) for commands and safety requirements. Documentation changes alone do not require starting the API, contacting external providers, or modifying any database.

See [list operations](LIST_OPERATIONS.md) for sparse ordering, group moves, bulk addition/removal, response reconciliation, limits, and migrations 6–7.
