# Task 1 Report: VOD manifest fetch robustness (I1, I2, M1)

**Status:** Complete  
**Date:** 2026-09-11  
**Brief:** `.superpowers/sdd/briefs/task-1-brief.md`

## Summary

Hardened `fetchWithTimeout` and `fetchManifestWithRetry` so upstream aborts map to `UPSTREAM_TIMEOUT` (504 in routes), portal/`buildUrl` failures propagate without a token retry, and the dead `refetchFileList` 404 branch was removed.

## Problems addressed

### I1 — AbortError without `code`

`fetchWithTimeout` races the timer abort against node-fetch v2, which often rejects first with `{ name: 'AbortError', code: undefined }`. Routes only treat `err.code === 'UPSTREAM_TIMEOUT'` as 504; other aborts became 500.

### I2 — `buildUrl` errors treated as fetch failures

`buildUrl` ran inside the same `try` as fetch. Throws such as `PIN_REQUIRED` were caught as attempt-1 failures, triggered `invalidate()`, and retried with `buildUrl({ refresh: true })`.

### M1 — Dead 404 refetch flag

`attempt(true, attempt1Status === 404)` never ran with `refetchFileList: true` because 404 on attempt 1 returns before retry. Removed the unused branch; second attempt always uses `refetchFileList: false`.

## Solution

### `fetchWithTimeout`

- Timer path: unchanged tagged error (`name: 'AbortError'`, `code: 'UPSTREAM_TIMEOUT'`).
- Fetch rejection path: `isAbortLike` (`AbortError` or `ABORT_ERR`) normalized via `normalizeAbortError` to the same shape so race losers from node-fetch still surface 504 correctly.

### `fetchManifestWithRetry`

- Attempt 1: `buildUrl({ refresh: startRefreshed, refetchFileList: false })` outside fetch `try`; throws propagate immediately (no fetch, no `invalidate`, no retry).
- Fetch only in `fetchStream(streamUrl)`; 401/403/timeout/network still invalidate once and retry with `buildUrl({ refresh: true, refetchFileList: false })`.
- 404/5xx on attempt 1 still returned as-is.

## Files changed

### `services/vod-manifest-fetch.js`

- Added `isAbortLike`, `normalizeAbortError`.
- `fetchWithTimeout`: normalize fetch-side abort rejections.
- `fetchManifestWithRetry`: split URL build from fetch; removed `attempt1Status === 404` refetch logic.

### `tests/unit/vod-manifest-fetch.test.cjs`

- Import `fetchWithTimeout`.
- **New:** `buildUrl throw on attempt 1 is not retried (no invalidate, buildUrl once)`.
- **New:** `fetchImpl AbortError (node-fetch v2 shape) is normalized to UPSTREAM_TIMEOUT` (both attempts abort).
- **New:** `fetchWithTimeout: fetch AbortError without code becomes UPSTREAM_TIMEOUT`.
- **Kept:** 404 on attempt 1 returns `attempts: 1` (existing loop).

## TDD workflow

1. Added three failing tests (+ stricter `buildUrl` retry test).
2. Observed failures: double `buildUrl`, missing `UPSTREAM_TIMEOUT` on fetch abort, timer regression briefly mis-tagged timeout as network error (fixed by keeping explicit timer error tags).
3. Implemented minimal service changes.
4. Re-ran full file.

## Verification

```bash
node --test tests/unit/vod-manifest-fetch.test.cjs
```

**Result:** 26 tests, 26 passed, 0 failed (exit code 0).

## Out of scope

- `server.js` route handlers (wiring tests are source-text only; unchanged).
- No git commit per task instructions.

## Notes

- `normalizeAbortError` is only applied to fetch rejections; the timer always constructs a fully tagged error directly (plain `Error` is not abort-like).
