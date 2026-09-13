# Task 3: Manifest-wait cancel must settle (C1)

Exclusive files:
- `src/services/video-player.js`
- `src/services/playback-errors.js`
- `tests/unit/video-player-403-recovery.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-3-report.md`

## Bug

`waitForInitialManifest` `cancel()` detaches and **never settles** the Promise. `playEpisode` in main.js sets `positionPersistLocked = true` around `await loadSource()`. If the user closes the player, `destroy()` → `cancelPendingManifestWait()` leaves `playEpisode` hanging → lock stays true → later resume/Continue Watching writes no-op.

Do **not** edit `main.js`. This task only makes the wait reject so `await loadSource()` can finish.

## Required

1. Add `PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED = 'LOAD_SUPERSEDED'`.
2. `cancel()` must `reject` a `PlaybackError` with that code (after detach). Message e.g. `Manifest wait cancelled: session replaced`.
3. `loadSource` / callers inside video-player that await the wait must **not** show an error pill for `LOAD_SUPERSEDED`. If `loadSource` currently surfaces the wait rejection as a player error, swallow `LOAD_SUPERSEDED` (return / resolve without failing the UI). The Promise `playEpisode` awaits must still reject or resolve — prefer reject with LOAD_SUPERSEDED so `finally` runs.
4. Do not change 403 refresh behavior.

## Tests (write first)

Add a test that: start `waitForInitialManifest`, call `cancelPendingManifestWait()`, assert the promise rejects with `code === 'LOAD_SUPERSEDED'`.

Read the existing 403 recovery tests and follow their VideoPlayer harness.

Run: `node --test tests/unit/video-player-403-recovery.test.cjs`
