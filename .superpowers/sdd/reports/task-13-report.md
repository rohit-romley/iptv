# Task 13 Report: Wire Netflix QoL into main.js + index.html

**Status:** DONE_WITH_CONCERNS  
**Date:** 2026-09-11  
**Exclusive files touched:** `src/main.js`, `index.html`, `tests/unit/qa-main-fixes.test.cjs`, `tests/unit/netflix-shell-integration.test.cjs`

## Summary

Wired wave-3 Netflix QoL into the app shell: hover-card jaw, player chrome seek/title/help, keyboard `seek-percent` / `next-episode` / `toggle-help`, My List wrapping grid (no billboard), hero logo + empty Welcome, attribute-safe `escapeHtml`, C1 persist unlock + `LOAD_SUPERSEDED` swallow, M5 category-route unsubscribe.

## Requirements (from brief)

| Requirement | Done |
|-------------|------|
| Imports: `PLAYBACK_ERROR_CODES`, `createHoverCard`, `heroLogoUrl` (no duplicate playback-errors import) | Yes |
| Attribute-safe `escapeHtml` (`&quot;` / `&#39;`) | Yes |
| `positionPersistLocked = false` after `destroy()` in `closeVideoOverlay` | Yes |
| Swallow `LOAD_SUPERSEDED` in `playEpisode` / `playVod` (finally still unlocks) | Yes |
| M5: `pendingCategoryUnsubscribe` + unsubscribe before re-subscribe and on falsy category route | Yes |
| Hover card: `has-hover-card`, 400 ms, `canHover` matchMedia, attach `#content-rows` | Yes |
| Re-attach after rows / grid / My List paints | Yes |
| `onSeekBy` on `createPlayerChrome`; `setTitleCard` from `setPlayerChromeTitle` | Yes |
| Esc closes help before resolver; `seek-percent` / `next-episode` / `toggle-help` | Yes |
| My List: `hideHero`, wrapping `.my-list-grid`, `contentCardHtml`, no `updateHeroBanner` | Yes |
| Empty My List copy + Browse Home CTA unchanged | Yes |
| `#hero-title` / `#hero-description` empty; `#hero-logo`; SVG search; See all stays **See all** | Yes |
| Search overlay z-index assertion 1300 → 900 | Yes |
| Do not rewrite `renderContentGrid`; no CSS files; no commit | Yes |

## Implementation

### Imports (`src/main.js`)

- `heroLogoUrl` added to the existing `./utils/hero-text.js` import (`heroDescriptionText` remains a class wrapper).
- `PLAYBACK_ERROR_CODES` added to the existing `./services/playback-errors.js` import (not duplicated).
- `import { createHoverCard } from './ui/hover-card.js'`.

### 1. `escapeHtml`

String replace for `& < > " '` so attribute interpolation is safe. `null`/`undefined` → `''`.

### 2. C1 lock + `LOAD_SUPERSEDED`

- After `this.videoPlayer.destroy()` in `closeVideoOverlay`, `this.positionPersistLocked = false`.
- `playEpisode` catch: if `error.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED` (or `'LOAD_SUPERSEDED'`), return without `showError`. `finally` still unlocks.
- Same swallow in `playVod` catch (`return false`; no toast / no `throwOnFailure` rethrow).

### 3. M5 category subscription

- Constructor: `this.pendingCategoryUnsubscribe = null` next to `pendingCategoryRouteId`.
- `openCategoryById`: if pending unsubscribe is a function, call and null it (covers found / unknown / re-park). Save the new `store.subscribe` return value.
- `applyRouteCategory(null)`: `pendingCategoryRouteId = null` and unsubscribe.

### 4. Hover card

Created in `init` after `setupEventListeners` (before `loadInitialData` paints rows):

- `document.body.classList.add('has-hover-card')`
- `createHoverCard({ root: document.body, delayMs: 400, canHover, onPlay/onList/onInfo/onRemove })`
- `this.hoverCard.attach(this.elements.contentRows)`

Re-`attach` after `renderContentRows`, `renderContentGrid`, and both branches of `applyMyListBrowseView`.

### 5. Player chrome

- `onSeekBy: (delta) => this.seekOverlayBy(delta)`
- `setPlayerChromeTitle` also calls `setTitleCard({ title, subtitle: currentPlaybackItem.subtitle, remaining: '' })`.

### 6. Keyboard

- Before `resolveKeyboardShortcut`: Esc + `isHelpOpen()` → `hideHelp()`, return.
- Cases: `seek-percent` (skip live; `duration * percent / 100` + `syncVideoTransport`), `next-episode` → `playNextEpisode()`, `toggle-help` → `toggleHelp()`. Default still no-ops.

### 7. My List grid

When items exist: `setHeroVisible(!view.hideHero)`, no `updateHeroBanner`, wrapping `.content-grid.my-list-grid` via `contentCardHtml`, per-card clicks like `renderContentGrid`. Empty state unchanged.

### 8–10. Hero / search / See all

- `index.html`: empty `#hero-title` and `#hero-description`; `<img id="hero-logo" class="hero-logo" alt="" hidden>` above the h1; 24×24 SVG magnifying glass (`aria-label="Search"`).
- `cacheElements`: `heroLogo: qs('#hero-logo')`.
- `updateHeroBanner`: always set title text; hide logo until meta.
- `loadHeroTitleMeta`: `heroLogoUrl(meta)`; use URL as-is if already `/api/image`, else `imageProxyService.getProxyUrl`. Logo shown → `heroTitle.hidden = true`; else title shown, logo hidden.
- Row button text remains **See all**.

## Tests (TDD)

Source-scan assertions were added first and run **before** production edits. Failures were missing-feature matches (`/&quot;/`, `/createHoverCard/`, `/LOAD_SUPERSEDED/`, `/isHelpOpen/`, `/hideHero/`, `/onSeekBy/`, `/pendingCategoryUnsubscribe/`, `/heroLogoUrl/`), not typos.

### RED

```bash
node --test tests/unit/qa-main-fixes.test.cjs tests/unit/netflix-shell-integration.test.cjs
```

New QoL tests failed as expected. F2-7 z-index test passed after updating 1300 → 900 (CSS already 900 from Task 11).

### GREEN

```bash
node --test tests/unit/qa-main-fixes.test.cjs tests/unit/netflix-shell-integration.test.cjs tests/unit/browse-shell-ux.test.cjs tests/unit/netflix-browse-integration.test.cjs
```

**Result:** 84 passed, 0 failed

### Added assertions (`qa-main-fixes.test.cjs`)

- `escapeHtml` contains `&quot;` and `&#39;`
- `createHoverCard` import, `has-hover-card`, `delayMs: 400`, attach
- `LOAD_SUPERSEDED` + `positionPersistLocked = false` in `closeVideoOverlay`; swallow in `playEpisode` / `playVod`
- `seek-percent` / `toggle-help` / `next-episode`; help Esc before `resolveKeyboardShortcut`
- `hideHero` / `my-list-grid` / `contentCardHtml`; no `updateHeroBanner`
- `onSeekBy` + `setTitleCard`
- `pendingCategoryUnsubscribe` constructor + open/apply
- `heroLogoUrl`, `#hero-logo`, empty hero copy, SVG search, no Explore All, See all kept

### `netflix-shell-integration.test.cjs`

- `.search-overlay` z-index **900**
- `onSeekBy: (delta) => this.seekOverlayBy(delta)` on chrome create

## Self-review

- Restored `renderContentGrid` after an attach insert briefly merged it into `renderContentRows` (caught before GREEN).
- Unsubscribing at the start of `openCategoryById` also covers found/unknown ids, not only the subscribe path.
- Did not rewrite `renderContentGrid` emoji placeholders (brief: optional, skip if tests pass).
- Hover attach on `#content-rows` is delegated; re-attach after `innerHTML` is idempotent.

## Concerns

- **No `.hero-logo` CSS** (Task 7 did not add it; this task cannot edit CSS). TMDB logos may paint at intrinsic size until a later CSS pass.
- **`playChannel` still toasts** on `LOAD_SUPERSEDED`. Brief only named `playEpisode` / `playVod`.
- **Browser QA is Wave 4** — hover delay, help Esc, My List grid, and hero logo were not exercised in a browser here.

## Git

No commit (per task instructions).
