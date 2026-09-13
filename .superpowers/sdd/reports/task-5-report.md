# Task 5 Report: Netflix player keyboard (0–9, N, ?)

**Status:** Complete  
**Date:** 2026-09-11  
**Branch context:** feat/netflix-parity (SDD Wave 1, T5)  
**Brief:** `.superpowers/sdd/briefs/task-5-brief.md`

## Summary

Extended the pure `resolveKeyboardShortcut` resolver with Netflix-style player shortcuts: digit keys seek to timeline percent (0–90%), `N` requests next episode, and `?` toggles help. All new actions set `preventDefault: true`. Digit seek and next-episode are suppressed on live streams, while typing in text fields and modifier keys continue to yield `none`. Existing Esc / F / M / Space / K / J / L / arrow behavior is unchanged. `main.js` was not wired (per brief).

## Requirements mapping

| Key | Action | Conditions |
|-----|--------|------------|
| `0`–`9` | `seek-percent` with `percent: 0` (0) or `10×digit` (1–9) | `playerOpen`, not typing, no modifier, not `isLive` |
| `n` / `N` | `next-episode` | Same as digits (VOD only) |
| `?` | `toggle-help` | `playerOpen`, not typing, no modifier (live OK) |

## Implementation

Added a block at the end of `resolveKeyboardShortcut` (after volume arrows), gated by `ui.playerOpen && !modified`:

1. `?` → `{ type: 'toggle-help', preventDefault: true }`
2. When `!ui.isLive`:
   - `n` / `N` → `{ type: 'next-episode', preventDefault: true }`
   - Single-character keys in `0`–`9` → `{ type: 'seek-percent', percent, preventDefault: true }` where `percent = key === '0' ? 0 : Number(key) * 10`

Typing targets are still rejected earlier via `if (typing) return none()`, so digits in search inputs are not captured.

## Files changed

### `src/utils/keyboard-shortcuts.js`

- New player shortcuts block for `?`, `n`/`N`, and digits `0`–`9`.

### `tests/unit/keyboard-shortcuts.test.cjs`

- **`digits 0–9 seek to percent on open VOD player; live and typing stay none`** — keys `1`, `0`, `9`; typing and live return `none`; closed player returns `none`.
- **`N requests next episode on open VOD player; live and closed stay none`** — `n` and `N`; live, closed, typing return `none`.
- **`? toggles help only when player is open`** — open player; closed and typing return `none`.

## TDD workflow

1. Added three test blocks covering all brief-listed cases plus closed-player and typing guards.
2. Implemented resolver logic in `keyboard-shortcuts.js`.
3. Ran the full keyboard-shortcuts unit file (includes existing integration-style main.js source checks).

## Verification

```bash
node --test tests/unit/keyboard-shortcuts.test.cjs
```

**Result:** 17 tests, 17 passed, 0 failed (exit code 0).

| New test | Result |
|----------|--------|
| digits 0–9 seek-percent / live & typing none | pass |
| N next-episode / live & closed none | pass |
| ? toggle-help / player closed none | pass |

All 14 pre-existing tests in the same file also pass.

## Out of scope (per brief)

- No changes to `src/main.js` (dispatcher must handle `seek-percent`, `next-episode`, `toggle-help` in a later task)
- No git commit

## Residual risks / notes

- **Shift+? vs `?` key:** Resolver matches `event.key === '?'` only; layouts that produce a different `key` without Shift may need follow-up (same pattern as other letter shortcuts).
- **Live + ?:** Help toggle is allowed on live (brief only restricts digits and N on live).
- **Modifier + digit:** Blocked by `!modified`; no explicit test, consistent with F/K/J/L.

## Concerns

Follow-up wiring in `main.js` is required before users see seek-percent, next episode, or help overlay behavior in the app; this task only defines and tests the resolver contract.
