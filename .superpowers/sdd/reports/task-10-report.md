# Task 10 Report: Player chrome QoL

**Status:** DONE_WITH_CONCERNS  
**Date:** 2026-09-11  
**Branch:** (unchanged — no commit per brief)  
**Brief:** `.superpowers/sdd/briefs/task-10-brief.md`

## Summary

`createPlayerChrome` now persists volume/mute, treats left/right video thirds as ±10s skip zones (no-op while live), shows a pause title card, relabels next-up cancel to **Watch credits**, and exposes a keyboard help overlay. Existing auto-hide, flash, spinner, seek tooltip, speed, LIVE, and next-up behaviours are unchanged.

## TDD workflow

1. Extended the fake-DOM harness (`video.volume` / `muted`, `#video-volume`, `onSeekBy` / `onSeekPercent` call tracking) and wrote failing tests for the brief’s required cases, plus live skip, awake-chrome tap-skip, Esc-closes-help, and destroy cleanup of the new nodes.
2. Ran `node --test tests/unit/player-chrome.test.cjs` — **RED** (12 failed / 26 passed). Failures were missing features (`1 !== 0.4`, storage `null !== '0.55'`, `seekBy` empty, `setTitleCard` / `toggleHelp` not functions, cancel text `'Cancel'`, CSS missing `.player-pause-card` / `#player-help`).
3. Implemented volume persist, skip zones, pause card, help overlay, and the Watch credits label in the exclusive files.
4. Re-ran the same command — **GREEN**: **38/38 pass**.

## Changes

### `src/ui/player-chrome.js`

| Addition | Behaviour |
|----------|-----------|
| Options `onSeekBy`, `onSeekPercent` | Default to noop. `onSeekBy(±10)` used by skip zones; `onSeekPercent` stored for T13 (not invoked here). |
| Volume persist | Keys `iptv_playback_volume` (clamped 0–1 string) and `iptv_playback_muted` (`'1'`/`'0'`). Applied on create to `video.volume` / `video.muted` and `#video-volume` if present. Written on `volumechange`. |
| Skip zones | Left/right third of the video (via `getBoundingClientRect` + `clientX`, with touch fallback) call `onSeekBy(±10)` and flash `back`/`forward`. Center keeps click-to-toggle / double-click fullscreen. Live (`is-live`) skips no-op. First idle tap still wake-only. |
| `setTitleCard({ title, subtitle, remaining })` | Lazy `.player-pause-card` in the overlay. Visible only while paused and not live. |
| Help | `toggleHelp` / `hideHelp` / `isHelpOpen`. `#player-help` lists Space/K, J/L or ←/→, ↑/↓, M, F, 0–9, N, Esc, ?. Esc on overlay (and document capture while open) closes help first. Help holds chrome awake. |
| Next-up cancel | Label **Watch credits** (class `.player-next-up-cancel` unchanged). |
| `destroy()` | Removes pause card + help; unbinds volume / skip / help listeners. |

Return value: existing methods plus `setTitleCard`, `toggleHelp`, `hideHelp`, `isHelpOpen`.

### `src/styles/player-chrome.css`

- `.player-pause-card`: bottom-left, large title, gradient scrim, `z-index: 2004`.
- `#player-help` / `.player-help-panel`: centered dim overlay, `max-width: 420px`, `kbd` + action rows, `z-index: 2005`.
- Chrome 56 safe: no `:has()`, no `inset`, no `gap`.

### `tests/unit/player-chrome.test.cjs`

New / updated cases:

- stored volume `0.4` applied on create (video + `#video-volume`)
- `volumechange` writes both storage keys (including clamp of `2.5` → `'1'`)
- left third → `onSeekBy(-10)` + flash `back`
- center → `onTogglePlay` after 250 ms
- right third skip; live skip no-op
- awake-chrome left tap skips instead of toggle
- `setTitleCard` then `setPaused(true)` shows title; play hides
- next-up cancel text is Watch credits
- `toggleHelp` adds `#player-help`; Esc closes help
- destroy removes pause card and help
- CSS contract for pause card, help, `max-width: 420px`

## Locked behavior (brief acceptance)

| Input | Expected |
|-------|----------|
| storage `iptv_playback_volume=0.4` on create | `video.volume === 0.4` |
| `volumechange` | writes `iptv_playback_volume` |
| click left third | `onSeekBy(-10)` |
| click center | `onTogglePlay` after timer |
| `setTitleCard` + `setPaused(true)` | pause card shows title |
| next-up cancel | `Watch credits` |
| `toggleHelp()` | `#player-help` present |

## Test command output

```
node --test tests/unit/player-chrome.test.cjs
```

**RED (before implementation):** 38 tests, 26 pass, 12 fail.

**GREEN (after implementation):**

```
ℹ tests 38
ℹ pass 38
ℹ fail 0
```

Pre-existing `MODULE_TYPELESS_PACKAGE_JSON` warning on `player-chrome.js` is unchanged (no `type: module` in package.json; out of exclusive-file scope).

## Self-review

- Skip zones use video rect, not overlay rect, so letterboxed chrome chrome-clicks are not treated as skip.
- Missing `clientX` (legacy click tests) treats the click as center so existing toggle/double-click tests keep passing.
- `destroy()` after `toggleHelp()` + `setTitleCard` clears the new nodes and document capture listener.

## Concerns / follow-ups

1. **`onSeekPercent` is accepted but never called** — digit 0–9 seek lives in `keyboard-shortcuts.js` (T5) and must be dispatched from `main.js` (T13).
2. **T13 must wire** `onSeekBy`, `setTitleCard(...)`, `toggleHelp` / `?`, and pass `storage` if the player should persist volume in production (defaults to `window.localStorage`).
3. **Document Esc vs close-player:** help swallows Esc on overlay keydown and via document capture while open. T13 should still prefer `isHelpOpen()` before `close-player` if a shortcut is handled before the event reaches those listeners.
4. **Pause card is appended to the overlay** (per brief), not `.video-overlay-player`. In letterboxed layouts it may sit on the overlay frame rather than the video box (next-up is anchored to the player).
5. **`src/ui/player-chrome.js` is large (~900 lines)** after this wave; further chrome work should consider splitting.
6. **No browser/E2E verification** — exclusive scope is unit tests only.

## Files touched (exclusive scope)

- `src/ui/player-chrome.js`
- `src/styles/player-chrome.css`
- `tests/unit/player-chrome.test.cjs`
