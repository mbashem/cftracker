---
name: develop-frontend
description: CFTracker frontend development and review conventions, including the boundary around running the application. Use whenever Codex changes or reviews the main CFTracker frontend outside backend and manage-contests.
---

# Develop CFTracker Frontend

Keep at most one consecutive blank line in code files, including tests and scripts. Lines containing only spaces or tabs count as blank. This rule does not apply to documentation, prose, or skill instruction files.

Apply this skill to the main CFTracker frontend, including files under `src/` and its root-level frontend configuration. Do not apply it to `backend/` or `manage-contests/`.

Follow `AGENTS.md` for indentation. Use four spaces per indentation level in new frontend files, including TypeScript, TSX, CSS, and tests. Keep the existing indentation style when editing an existing file.

## Do Not Run The Application Without A Request

- Do not start, serve, preview, open, or interact with the running application unless the user explicitly asks for real-app execution in the current request.
- This includes starting a development or preview server and using Browser, Chrome, Playwright, or similar UI automation against a running instance. Do not interact with an instance that is already running either.
- A request to implement, diagnose, test, verify, or review frontend code does not by itself authorize running the application.
- Static code inspection and non-interactive unit tests, typechecking, linting, and production builds remain allowed unless the user restricts them.
- If adequate verification requires the running application but the user has not requested it, report that the live-app check was not run.

## Use The Repository Node Version

- Before running Node or npm commands, read `.nvmrc` and use that exact Node version.
- If the inherited shell resolves a different version, run the command through NVM with the `.nvmrc` version. Do not add compatibility flags or weaken repository scripts to accommodate the inherited version.

## Prefer Undefined For Missing Values

- Use `undefined` for absent or unspecified application values.
- Use `null` only when a platform, library, external API, or persisted-data contract requires it, or when a React component intentionally renders nothing.
- Preserve `null` at those boundaries unless the application deliberately normalizes the value to `undefined`.

## Reuse Existing Utilities

- Use existing helpers from `src/util` and related modules whenever they match the behavior you need. For presence checks, use `isDefined` or `!isDefined` from `src/util/util.ts` so values such as `false`, `0`, and empty strings still count as present.

## Use Typed Errors

- Return a discriminated `Result<T>` for expected failures at new or changed service boundaries. Use `AppError` with a stable code, a user-facing message, and an explicit retryable flag. Branch on the code when callers need different recovery behavior.
- Set `retryable` only when the caller can safely repeat the same request. Reconcile an uncertain write with authoritative data before offering another attempt. Conflicts that require a new destination or input are not retryable as-is.
- When preserving an existing exception or promise-rejection contract, throw an `AppError`. Narrow unknown errors at external boundaries and log diagnostic details there. The caller owns user notifications.
