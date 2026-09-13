# Task 11 Report: Subtitle appearance + search overlay under nav

**Date:** 2026-09-11  
**Branch/worktree:** iptv-proxy (uncommitted)  
**Exclusive files touched:** `src/services/subtitle-manager.js`, `src/styles/video.css`, `tests/unit/subtitle-modal-escape.test.cjs`

## Summary

Implemented persisted subtitle cue size/background preferences with CSS variable wiring and modal controls (injected at runtime so `index.html` did not need edits). Hardened subtitle search result rendering with `escapeHtml`. Adjusted search overlay CSS so it sits below the fixed top nav instead of covering it.

## Subtitle appearance

### localStorage

| Key | Values | Default |
|-----|--------|---------|
| `iptv_subtitle_size` | `small`, `medium`, `large` | `medium` |
| `iptv_subtitle_bg` | `0`, `1` | `1` (background on) |

### CSS variables

Applied on `document.documentElement` and `#video-overlay` when present:

| Size | `--cue-size` |
|------|----------------|
| small | `1rem` |
| medium | `1.25rem` |
| large | `1.5rem` |

| Background | `--cue-bg` |
|------------|------------|
| on (`1`) | `rgba(0, 0, 0, 0.65)` |
| off (`0`) | `transparent` |

Defaults also declared on `.video-overlay` in `video.css`.

### UI

- On `init()`, if `#subtitle-size` / `#subtitle-bg` are missing, a `.subtitle-appearance` row is inserted after the language/search `.modal-controls`.
- Change handlers call `setSubtitleSize` / `setSubtitleBackground`, persist to localStorage, and refresh CSS variables.
- Opening the subtitle modal re-syncs control values and reapplies appearance.

### XSS / escaping

- `displayResults`: release name, file id, and FPS label passed through `escapeHtml` before `innerHTML`.
- `showLoading` / `showError`: messages escaped.

## Search overlay (CSS)

`.search-overlay` updated:

- `top: var(--nav-height, 68px)` with `left` / `right` / `bottom: 0` (removed `inset: 0`).
- `z-index: 900` (nav remains at 1000).
- `background: var(--bg, #141414)`.

Header/input layout unchanged; input stays at the top of the overlay body.

## Subtitle cue styling

Added `.video-overlay-player video::cue` using `var(--cue-size)` and `var(--cue-bg)`.

## Tests (TDD)

Extended `tests/unit/subtitle-modal-escape.test.cjs`:

1. Existing Escape / player-close guards (main.js source scan) — unchanged expectations.
2. Subtitle manager persistence keys and `--cue-*` application (source scan).
3. `escapeHtml` usage in `displayResults`, `showLoading`, `showError`.
4. `video.css` contains `video::cue`, search overlay `top:` (not `inset: 0`), `z-index: 900`.

**Command:** `node --test tests/unit/subtitle-modal-escape.test.cjs`  
**Result:** 5 passed, 0 failed.

## Concerns / follow-ups

1. **`tests/unit/netflix-shell-integration.test.cjs`** still asserts search overlay `z-index: 1300`; that test was out of scope for Task 11 but may fail in a full suite run until updated elsewhere.
2. **Mobile nav height:** search overlay uses `--nav-height` (68px desktop). On mobile, `--mobile-nav-height` (104px) is not referenced here; search may still overlap the two-row mobile nav unless a later wave sets `--nav-height` responsively or adjusts overlay `top`.
3. **Appearance controls** are injected by JS rather than static HTML; if `init()` never runs, controls won't exist (same as other subtitle modal wiring).
4. **`::cue` support** is browser-dependent; WebKit/Chromium generally honor size/background on cues when using `<track>` WebVTT.

## Files changed

- `src/services/subtitle-manager.js` — appearance API, localStorage, DOM injection, escaping.
- `src/styles/video.css` — cue vars/rules, search overlay positioning, appearance row styles.
- `tests/unit/subtitle-modal-escape.test.cjs` — new assertions for T11.

**Git commit:** not performed (per task instructions).
