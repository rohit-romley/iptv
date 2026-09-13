# Task 9 Report: Swiper page-sized arrow jumps

**Date:** 2026-09-11  
**Status:** Complete  
**Branch:** (unchanged — no commit per brief)

## Summary

Netflix-style row arrows now advance by roughly one viewport width minus an 80px peek, so the next titles remain partially visible. Trackpad/wheel free-mode panning is unchanged.

## TDD workflow

1. Added failing tests for `pageJumpTranslate` math and `buildRowSwiperOptions` `on.navigationNext` / `on.navigationPrev` behavior.
2. Implemented `pageJumpTranslate`, wired navigation handlers, and capture-phase click binding to override Swiper’s default one-slide `slideNext` / `slidePrev`.
3. Re-ran `node --test tests/unit/swiper-registry.test.cjs` — **7/7 pass**.

## Changes

### `src/utils/swiper-registry.js`

| Export / symbol | Purpose |
|-----------------|--------|
| `pageJumpTranslate(currentTranslate, direction, viewportWidth, peekPx = 80)` | Pure jump math: `currentTranslate - direction * Math.max(40, viewportWidth - peekPx)` |
| `applyRowPageJump(swiper, direction)` | Clamps to `minTranslate`/`maxTranslate`, `setTransition(400)`, updates progress/index/classes when present |
| `buildRowSwiperOptions` → `on.init` | Capture-phase listeners on nav buttons: `preventDefault` + `stopImmediatePropagation` so Swiper Navigation does not move one slide |
| `buildRowSwiperOptions` → `on.navigationNext` / `navigationPrev` | Same page jump (used by tests and if events fire programmatically) |

Preserved: `slidesPerView: 'auto'`, `freeMode: true`, breakpoints, registry idempotency (unchanged API surface except new export).

### `tests/unit/swiper-registry.test.cjs`

- **`pageJumpTranslate`:** `0` + next + width `1000` + peek `80` → `-920`; reverse prev → `0`; small viewport minimum step `40`.
- **`buildRowSwiperOptions` navigation:** Handlers set translate `-920` then `0` with transition `400`.
- Existing registry / wheel / breakpoint tests untouched.

## Locked behavior (brief acceptance)

| Input | Expected |
|-------|----------|
| translate `0`, direction `1`, width `1000`, peek `80` | `-920` |
| translate `-920`, direction `-1`, width `1000`, peek `80` | `0` |

## Swiper integration note

Swiper’s Navigation module calls `slideNext()` **before** emitting `navigationNext`. Without interception, a click would move one slide and then our handler would jump from the wrong origin. **Mitigation:** `on.init` attaches capture-phase click handlers on `swiper.navigation.nextEl` / `prevEl` that run before Swiper’s bubble handlers and perform the page jump only.

If `navigationNext` / `navigationPrev` fire without going through those buttons (unusual), handlers still apply a page jump from the current translate — same as direct handler invocation in unit tests.

## Test command output

```
ℹ tests 7
ℹ pass 7
ℹ fail 0
```

## Concerns / follow-ups

1. **No E2E/browser test** for capture-phase binding vs real Swiper Navigation — unit tests cover math and handler wiring only.
2. **`on.init` binding is not idempotent** if Swiper re-inits the same DOM nodes without destroy; unlikely in current Home row lifecycle but worth noting if rows are hot-swapped.
3. **Viewport width** uses `swiper.width` then `swiper.el.clientWidth`; zero width yields a 40px minimum step only — edge case on hidden rows.
4. **`navigationNext` after default slide** could double-jump if capture binding ever fails (e.g. custom nav markup); monitor in manual QA on TVIP/browser.

## Files touched (exclusive scope)

- `src/utils/swiper-registry.js`
- `tests/unit/swiper-registry.test.cjs`
