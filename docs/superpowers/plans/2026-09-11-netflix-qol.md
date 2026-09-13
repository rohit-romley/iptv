# Netflix QoL Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Do **not** git commit (owner rule: commit only when asked). Write the report file instead.

**Goal:** Close the remaining Netflix UI/UX/QoL gaps and unfixed Wave 5 robustness bugs, then verify every surface in ego-browser.

**Architecture:** Parallel exclusive-file waves. New hover-card module + CSS/row/player/modal/keyboard/server fixes first; `src/main.js` last.

**Tech Stack:** Vanilla JS + Vite, Express, node:test `.cjs`.

## Global Constraints

- Do not commit.
- TDD: failing test first, then minimal code.
- No new portal endpoints. No tile trailer video (one stream token per account).
- No profiles, match %, Skip Intro, notifications.
- Keep existing public function names unless the brief says to add/replace one.
- 2-space indent. ESM in `src/`, CJS in `services/` and `tests/unit/`.
- Attribute-safe escaping: `& " ' < >` when interpolating into HTML attributes.
- Touch: no hover jaw (`matchMedia('(hover: hover)')`).
- Hover delay: **400 ms**.
- Volume persist key: `iptv_playback_volume`. Mute persist key: `iptv_playback_muted`.
- Help overlay id: `player-help`. Pause card class: `player-pause-card`.
- Do not edit files outside your Exclusive files list.

## File map

| File | Owner task |
|------|------------|
| `services/vod-manifest-fetch.js` | T1 |
| `services/image-allowlist.js` | T2 |
| `src/services/video-player.js`, `src/services/playback-errors.js` | T3 |
| `server.js`, `services/vod-item.js` | T4 |
| `src/utils/keyboard-shortcuts.js` | T5 |
| `src/ui/hover-card.js`, `src/styles/hover-card.css` | T6 |
| `src/styles/components.css`, `layout.css`, `responsive.css`, `index.css` | T7 |
| `src/ui/detail-modal.js`, `detail-modal.css`, `src/utils/detail-meta.js`, `display-title.js` | T8 |
| `src/utils/swiper-registry.js` | T9 |
| `src/ui/player-chrome.js`, `player-chrome.css` | T10 |
| `src/services/subtitle-manager.js`, `src/styles/video.css` | T11 |
| `src/utils/my-list-view.js`, `src/utils/hero-text.js` | T12 |
| `src/main.js`, `index.html` | T13 |

## Parallel Execution Map

Default execution: **parallel waves**.

| Wave | Tasks | Depends on | Notes |
|------|-------|------------|-------|
| 1 | T1 T2 T3 T4 T5 T6 T7 T8 T9 | — | All exclusive |
| 2 | T10 T11 T12 | Wave 1 | Player / search CSS / my-list |
| 3 | T13 | Wave 2 | `main.js` + `index.html` only |
| 4 | Browser QA + fixes | Wave 3 | ego-browser space 7 |

**Exclusive ownership (wave 1):**
- T1: `services/vod-manifest-fetch.js`, `tests/unit/vod-manifest-fetch.test.cjs`
- T2: `services/image-allowlist.js`, `tests/unit/image-proxy-allowlist.test.cjs`
- T3: `src/services/video-player.js`, `src/services/playback-errors.js`, `tests/unit/video-player-403-recovery.test.cjs`
- T4: `server.js`, `services/vod-item.js`, `tests/unit/vod-item-route.test.cjs`
- T5: `src/utils/keyboard-shortcuts.js`, `tests/unit/keyboard-shortcuts.test.cjs`
- T6: `src/ui/hover-card.js`, `src/styles/hover-card.css`, `tests/unit/hover-card.test.cjs`
- T7: `src/styles/components.css`, `src/styles/layout.css`, `src/styles/responsive.css`, `src/styles/index.css`
- T8: `src/ui/detail-modal.js`, `src/styles/detail-modal.css`, `src/utils/detail-meta.js`, `src/utils/display-title.js`, `tests/unit/detail-meta.test.cjs`, `tests/unit/display-title.test.cjs`, `tests/unit/detail-modal.test.cjs`
- T9: `src/utils/swiper-registry.js`, `tests/unit/swiper-registry.test.cjs`

**Wave 2 exclusive:**
- T10: `src/ui/player-chrome.js`, `src/styles/player-chrome.css`, `tests/unit/player-chrome.test.cjs`
- T11: `src/services/subtitle-manager.js`, `src/styles/video.css`, `tests/unit/subtitle-modal-escape.test.cjs`
- T12: `src/utils/my-list-view.js`, `src/utils/hero-text.js`, `tests/unit/my-list-view.test.cjs`, `tests/unit/hero-text.test.cjs`

**Wave 3 exclusive:**
- T13: `src/main.js`, `index.html`, `tests/unit/qa-main-fixes.test.cjs`, `tests/unit/netflix-shell-integration.test.cjs`
