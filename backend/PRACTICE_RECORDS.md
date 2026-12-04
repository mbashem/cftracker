# List-item practice records

Each `(list_id, problem_id)` has one editable practice summary stored directly on `list_items`. The same problem can have independent summaries in different lists. There is no session history or timer. Removing an item deletes its summary; deleting a list cascades to its items and summaries.

The backend validates and stores supplied data. It does not fetch Codeforces submissions, initialize status, infer details, or synchronize practice records. The frontend supplies any initial status it derives from available Codeforces data. Unavailable provider data must not be treated as evidence of no submissions.

## Fields

Practice fields are nullable and appear explicitly in item responses, alongside the existing list item fields and `updated_at`.

| Field | Accepted values |
| --- | --- |
| `status` | `not_started`, `attempted`, `in_progress`, `solved`, or `null` |
| `help_used` | `none`, `test_case`, `hint`, `editorial`, `solution`, or `null` |
| `solved_on` | RFC 3339 date and time with a timezone, up to millisecond precision, or `null`. UTC years 0001–9999 are supported. Responses use UTC (`Z`). |
| `time_spent` | Active seconds as a JSON integer from 0 through 2,147,483,647, or `null` |
| `notes` | Plain text, at most 512 Unicode code points, or `null` |
| `difficulty` | `easy`, `medium`, `hard`, or `null` for this list entry |

Status and help are PostgreSQL enums with matching Go types. Values are case-sensitive. Null status means uninitialized, distinct from `not_started`. Null help means not recorded, distinct from `none`. Help is a single summary value in the order None → Test Case → Hint → Editorial → Solution: record the highest level used. Explicit edits may correct it downward or clear it.

All details are independent of status: notes and help can be recorded before solving, and solved items need no solve time, active time, or help. Reopening preserves all omitted details. A solved status never supplies a historical solve time automatically. Future timestamps are accepted. The database stores the instant as `timestamptz(3)`. Zero seconds records zero active time; it does not mean missing. Text whitespace and line breaks are preserved; the empty string is normalized to null. Invalid UTF-8, NUL text, invalid timestamps, fractional/negative active time, and unknown enum values are rejected.

## Add items

`POST /api/v1/lists/:listId/items` is the sole add API, for both one problem and a batch. It requires authentication. The frontend wraps a single addition in an array; it never supplies positions. An optional top-level `before_problem_id` inserts all new items before one existing problem in request order. Omitted or null appends the batch to the end of the list. See [list operations](LIST_OPERATIONS.md) for rank allocation and anchor errors.

```json
{"items":[{"problem_id":"1900A","status":"solved","help_used":"hint","solved_on":"2026-11-09T14:30:00Z","time_spent":2100,"notes":"Check the invariant first.","difficulty":"hard"}]}
```

Success returns `200` with complete newly saved records in `added` and their positions in `order`. If `rebalanced` is true, `order` instead contains every list item's final position. A duplicate problem, whether already saved or repeated in the request, is skipped individually and reported in `duplicate_problem_ids`; other insertions succeed. Duplicate-only requests that pass the full-input quota check return `200` with no added records and an empty order unless rescaling occurred; a full list rejects them with `409`. Existing practice data is preserved. The backend does not pre-query existing IDs. Every request is validated before insertion, and capacity is checked up front using the locked stored count plus the complete input length, without discounting duplicates. Projected quota overflow rejects the whole request before any write. Admitted requests increment the stored counter only by rows actually inserted; other nonduplicate failures roll back the operation. See [list operations](LIST_OPERATIONS.md) for the full response contract.

The old single-add PUT route is removed. Deploy the matching frontend and backend together. Adding a problem without practice fields leaves them null and uninitialized.

## Update an item

`PATCH /api/v1/lists/:listId/item/:itemId` accepts the practice fields above. Future editable fields can extend the same contract. Problem IDs cannot contain `/`. Percent-encode the problem ID as one path component. Omitted fields retain their saved values. Explicit `null` clears any practice field. Empty notes also clear notes. This endpoint has no initialization mode or conditional status-write behavior.

```json
{
  "status": "in_progress",
  "notes": null
}
```

This reopens the item and clears notes while retaining its help, solve timestamp, and active time. Success returns `200 {"message":"Item updated","item":...}` with the complete saved item. The update sets `updated_at = CURRENT_TIMESTAMP` in the same SQL statement; even unchanged supplied values refresh the timestamp. `created_at` is preserved. No item timestamp trigger is installed. Position changes also update this timestamp; unchanged positions and deleted neighbors do not. See [list operations](LIST_OPERATIONS.md).

Empty patches, unknown properties, list item/order/timestamp fields, and trailing JSON are rejected. Validation considers only fields marked as supplied. A successful update uses one ownership-scoped SQL statement built from a fixed allowlist: omitted fields have no assignment or value parameter. Values are bound through positional PostgreSQL parameters. There is no revision token or optimistic concurrency contract.

## Reads, errors, and limits

`GET /api/v1/lists/:listId` returns complete practice fields and the account's `my_rating` for each problem in the `items` envelope. Empty lists return `[]`. Items are ordered by position, creation time, and problem ID.

- `400 {"error":"Invalid format"}`: invalid JSON, field types, or PATCH shape.
- `400 {"error":"invalid practice fields"}` reports invalid enum, timestamp, time, or notes values. HTTP handlers validate and normalize practice fields before calling the repository. PostgreSQL constraints protect stored data.
- `401`: authentication required.
- `404 {"error":"Item does not exist"}`: PATCH targets a missing item, missing list, or another user's item. These are intentionally indistinguishable. Other list operations retain their existing `List does not exist` response.
- `409`: the stored item count plus complete input length exceeds capacity; nothing is inserted. For admitted requests, duplicate problems instead appear in the successful `200` response.
- `500 {"error":"Failed to update item"}`: unexpected update failure; SQL details stay in server logs.

Existing list-name, account/list quotas, 16 KiB single-item body cap, authentication, and write-rate limits remain in force. No Codeforces ownership verification is needed to use lists.

## Personal problem rating

`PUT /api/v1/problems/:problemId/rating` is the only write endpoint for `my_rating` and works independently of list membership. It requires authentication and accepts a JSON integer from 800 through 3500 in steps of 100, such as `{"my_rating":1800}`. Send `{"my_rating":null}` to clear it. Both operations return `204` on success. Invalid requests return `400`.

`user_problem_ratings` stores one value per account and problem. Each list shows the same personal rating for that problem. Removing an item or deleting its list leaves the rating available. Deleting the account removes its ratings.

List add and item PATCH reject a supplied `my_rating` field. CSV export includes the saved rating for reference. CSV import applies list-specific practice fields such as difficulty.

## Migration and verification

Migration `000005_add_list_item_practice` adds nullable practice columns. Existing items retain their timestamps and start with blank practice difficulty. Migration `000006_create_user_problem_ratings` creates the separate personal rating table. Version 9 renames saved `difficult` values to `hard` in place. CSV import also reads the old label and saves it as `hard`. Apply migrations through version 9 before deploying the matching backend and frontend.

Rolling back version 5 permanently removes practice data and its enum types but preserves list items, positions, and timestamps. The named `list_items` rollback target remains version 3 and still removes the table. See [migration flow](MIGRATION_FLOW.md).

Unit tests cover validation, presence/null semantics, handlers, routing, and CORS with repository mocks. PostgreSQL tests cover persistence, ownership, independent lists, timestamps, per-item duplicate handling and quota rollback, clearing, cascades, and constraints. Migration lifecycle tests cover seeded version-4 upgrade, version-5 rollback, and reapplication. Real database checks require explicit setup/cleanup authorization under the repository skills; see [testing](TESTING.md).
