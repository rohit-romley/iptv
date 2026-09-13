# Task 1: VOD manifest fetch robustness (I1, I2, M1)

Read first. Exclusive files only:
- `services/vod-manifest-fetch.js`
- `tests/unit/vod-manifest-fetch.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-1-report.md`

## Bugs

**I1:** `fetchWithTimeout` aborts the controller then races the fetch. node-fetch v2 often rejects first with `{ name: 'AbortError', code: undefined }`. Routes in `server.js` only map `err.code === 'UPSTREAM_TIMEOUT'` to 504, so a real abort becomes 500.

**I2:** `attempt()` calls `buildUrl` then fetch in one function. The outer `try` treats a `buildUrl` throw (`PIN_REQUIRED`, portal errors) as a dead-token fetch failure, `invalidate()`s, and retries `buildUrl({ refresh: true })`.

**M1:** `attempt(true, attempt1Status === 404)` is dead. A 404 is not an auth rejection, so attempt 1 already returned at the `ok || !isAuthRejection` branch. Policy in the file header: 404/5xx on attempt 1 are returned as-is. Drop the unused `refetchFileList` 404 retry (always pass `false`).

## Required behavior

1. `fetchWithTimeout`: any `AbortError` / `ABORT_ERR` (timer or fetch) is rethrown as `Error` with `name: 'AbortError'` and `code: 'UPSTREAM_TIMEOUT'`. Message may keep `upstream timeout after N ms`.
2. `fetchManifestWithRetry`: call `buildUrl` *outside* the fetch try. If `buildUrl` throws, propagate immediately — no `invalidate()`, no second attempt.
3. Only fetch/timeout/network failures and 401/403 trigger invalidate + one retry.
4. 404/5xx on attempt 1 still return as-is. Second attempt always `refetchFileList: false`.

## Tests to add (write first, watch fail)

- abort from `fetchImpl` (reject `{ name: 'AbortError' }`) is normalized to `code === 'UPSTREAM_TIMEOUT'`
- `buildUrl` throw on attempt 1 is not retried (`buildUrl` called once, `invalidate` not called)
- 404 on attempt 1 returns attempts: 1 (existing if present — keep)

Run: `node --test tests/unit/vod-manifest-fetch.test.cjs`
