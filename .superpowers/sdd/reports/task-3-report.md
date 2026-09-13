# Task 3 Report: Manifest-wait cancel must settle (C1)

**Status:** Complete  
**Date:** 2026-09-11  
**Brief:** `.superpowers/sdd/briefs/task-3-brief.md`

## Summary

Fixed a hang where `waitForInitialManifest`’s `cancel()` detached listeners and cleared timers but never settled its Promise. When `destroy()` / a superseding `loadSource()` called `cancelPendingManifestWait()`, `playEpisode`’s `await loadSource()` never finished, leaving `positionPersistLocked` stuck and blocking Continue Watching writes.

Cancellation now rejects with `PlaybackError` code `LOAD_SUPERSEDED`. `loadSource()` still propagates that rejection (so caller `finally` runs) but skips the error pill and error-level log.

## Problem

Flow before fix:

1. `playEpisode` sets `positionPersistLocked = true` and `await loadSource()`.
2. First manifest wait is pending (e.g. 403 refresh in flight).
3. User closes player or opens another title → `destroy()` → `cancelPendingManifestWait()`.
4. `cancel()` called `detach()` only; the manifest-wait Promise stayed pending forever.
5. `loadSource()` never returned; lock never cleared.

The superseded-load test intentionally left the first load “pending” to avoid late `MANIFEST_TIMEOUT` toasts, but that traded away settlement for callers.

## Solution

### `playback-errors.js`

- Added `PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED = 'LOAD_SUPERSEDED'`.
- Not added to `STREAM_FAILURE_CODES` / `isStreamFailure` (supersession is not a stream-start failure).

### `video-player.js`

**`waitForInitialManifest` → `cancel()`**

After `detach()`, reject with:

```js
new PlaybackError('Manifest wait cancelled: session replaced', {
  code: PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED,
  mode: PLAYBACK_MODES.FAILED
});
```

**`loadSource()` catch**

- If `error.code === LOAD_SUPERSEDED`: debug log only, no `showPlayerError`, still `throw error`.
- 403 refresh / cap / timeout behavior unchanged.

**Docs**

- Updated JSDoc on `waitForInitialManifest` and `cancelPendingManifestWait` to describe LOAD_SUPERSEDED settlement instead of “never settles”.

## Files changed

| File | Change |
|------|--------|
| `src/services/playback-errors.js` | New `LOAD_SUPERSEDED` code |
| `src/services/video-player.js` | `cancel()` rejects; `loadSource` swallows UI for superseded |
| `tests/unit/video-player-403-recovery.test.cjs` | C1 unit test; superseded `loadSource` test expects reject + no pill |

## TDD workflow

1. Added `C1: cancelPendingManifestWait rejects the manifest wait with LOAD_SUPERSEDED` (failed: hang / unhandled pending).
2. Updated superseded `loadSource` test: first load must reject with `LOAD_SUPERSEDED`, error pill stays hidden, no late timeout rejection.
3. Implemented production changes.
4. Re-ran full test file.

## Verification

```bash
node --test tests/unit/video-player-403-recovery.test.cjs
```

**Result:** 12 tests, 12 passed, 0 failed (exit code 0).

| Test | Result |
|------|--------|
| D-11 static (timeout + MANIFEST_TIMEOUT) | pass |
| D-11 static (isStreamFailure) | pass |
| D-11 403 → refresh → MANIFEST_PARSED resolves | pass |
| D-11 refresh cap → FALLBACK_EXHAUSTED | pass |
| D-11 non-403 fatal | pass |
| D-11 MANIFEST_TIMEOUT | pass |
| D-11 refresh failed (403 on refreshed manifest) | pass |
| D-11 non-403 on refreshed manifest | pass |
| D-11 non-fatal 403 during refresh | pass |
| **C1 cancel → LOAD_SUPERSEDED** | pass |
| D-11 superseded load (no late toast, no pill) | pass |
| D-11 settle-window recheck 403 | pass |

## Out of scope (per brief)

- No `main.js` changes (callers should treat `LOAD_SUPERSEDED` like any other `loadSource` rejection in `finally`; not verified in this task).
- No change to 403 refresh logic.
- No git commit.

## Follow-ups / concerns

- **`main.js` / UI callers:** Should ignore or downgrade user-facing handling for `LOAD_SUPERSEDED` if they toast on every `loadSource` rejection (video-player already suppresses the pill).
- **`isStreamFailure`:** Deliberately excludes `LOAD_SUPERSEDED`; routing logic that keys off stream failures is unaffected.
- **Destroy while no superseding load:** Closing the player during manifest wait now rejects `loadSource` with `LOAD_SUPERSEDED` instead of hanging — correct for lock release; ensure close path does not treat that as a user-visible failure.
