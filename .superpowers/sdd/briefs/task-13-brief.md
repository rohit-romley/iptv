# Task 13: Wire Netflix QoL into main.js + index.html

Exclusive files:
- `src/main.js`
- `index.html`
- `tests/unit/qa-main-fixes.test.cjs`
- `tests/unit/netflix-shell-integration.test.cjs`

Do not commit. TDD (source-scan tests first where you extend those files). Report: `.superpowers/sdd/reports/task-13-report.md`

`main.js` is ~6k lines. Make **small surgical edits**. Do not refactor unrelated code.

## Imports to add

```js
import { PLAYBACK_MODES, PLAYBACK_ERROR_CODES, isStreamFailure } from './services/playback-errors.js';
// replace the existing PLAYBACK_MODES / isStreamFailure import — do not duplicate
import { createHoverCard } from './ui/hover-card.js';
import { heroLogoUrl } from './utils/hero-text.js';
```

`hero-text` helpers are already used via methods on the class (`this.heroDescriptionText`). Check whether `heroDescriptionText` is imported or a class wrapper — do not break existing imports. Add `heroLogoUrl` next to whatever already imports from `./utils/hero-text.js`. If hero-text is not imported (methods are local wrappers), add a named import.

## 1. Attribute-safe escapeHtml

Replace `escapeHtml` with:

```js
escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
```

Add a source-scan test in qa-main-fixes that `escapeHtml` contains `&quot;` and `&#39;`.

## 2. C1 lock + LOAD_SUPERSEDED

- In `closeVideoOverlay`, after `this.videoPlayer.destroy()`, set `this.positionPersistLocked = false`.
- In `playEpisode` catch: if `error && error.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED` (or `'LOAD_SUPERSEDED'`), do **not** `showError` / toast. `finally` still unlocks.
- Same swallow in `playVod` catch if it toasts on loadSource failure.

## 3. M5 category subscription

- Add `this.pendingCategoryUnsubscribe = null` in constructor near `pendingCategoryRouteId`.
- In `openCategoryById`, before `store.subscribe`, if `this.pendingCategoryUnsubscribe` is a function, call it and null it. Save the new unsubscribe.
- In `applyRouteCategory`, when `id` is falsy, set `this.pendingCategoryRouteId = null` and unsubscribe.

## 4. Hover card

In init (near other UI setup, after content-rows exists):

```js
document.body.classList.add('has-hover-card');
this.hoverCard = createHoverCard({
  root: document.body,
  delayMs: 400,
  canHover: () => window.matchMedia && window.matchMedia('(hover: hover)').matches,
  onPlay: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.handleVodItemClick(item); },
  onList: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.toggleMyList(item, 'vod'); },
  onInfo: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.openDetailOverlay(item, 'vod'); },
  onRemove: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.removeFromContinueWatching(item); }
});
this.hoverCard.attach(this.elements.contentRows);
```

Re-`attach` after `renderContentRows` / `renderContentGrid` / `applyMyListBrowseView` if attach is idempotent (it is). Safe to call attach on the same container each paint.

## 5. Player chrome callbacks

In `createPlayerChrome({...})` add:

```js
onSeekBy: (delta) => this.seekOverlayBy(delta),
```

After overlay play starts / when setting the chrome title, also:

```js
this.playerChrome?.setTitleCard({
  title: /* current player title string */,
  subtitle: this.currentPlaybackItem?.subtitle || '',
  remaining: ''
});
```

Call `setTitleCard` from `setPlayerChromeTitle` if that method exists — keep one place.

## 6. Keyboard switch

In `handleAppKeydown`, **before** `resolveKeyboardShortcut`:

```js
if (isEscapeKey && this.playerChrome && this.playerChrome.isHelpOpen && this.playerChrome.isHelpOpen()) {
  event.preventDefault?.();
  this.playerChrome.hideHelp();
  return;
}
```

Add cases:

```js
case 'seek-percent': {
  if (this.isLivePlayback()) break;
  const duration = Number(this.videoPlayer.getDuration() || 0);
  if (duration > 0) {
    this.videoPlayer.seek(duration * (Number(action.percent) || 0) / 100);
    this.syncVideoTransport();
  }
  break;
}
case 'next-episode':
  this.playNextEpisode();
  break;
case 'toggle-help':
  this.playerChrome?.toggleHelp();
  break;
```

Keep a default that does nothing.

## 7. My List grid

`applyMyListBrowseView`: when `view.layout === 'grid'` (or items.length):

- `this.setHeroVisible(false)` always (view.hideHero)
- Do **not** `updateHeroBanner`
- Render a wrapping grid using `contentCardHtml` (same as rows), **not** Swiper:

```js
const cards = view.items.map((item) => this.contentCardHtml(item, 'vod')).join('');
this.elements.contentRows.innerHTML = `
  <div class="content-grid my-list-grid">
    <div class="content-grid-header"><div class="content-grid-title">My List</div></div>
    <div class="content-grid-items">${cards}</div>
  </div>`;
```

Bind card clicks like the existing grid (see `renderContentGrid` click binding ~2620). Empty state stays as-is.

If `.content-grid-items` CSS is already a wrap grid, reuse it. Do not add a new CSS file.

## 8. Hero logo + no Welcome

- `index.html`: set `#hero-title` text to empty; `#hero-description` empty. Add `<img id="hero-logo" class="hero-logo" alt="" hidden>` above the h1 (or inside `.hero-content`).
- In constructor `this.elements.heroLogo = qs('#hero-logo')`.
- `updateHeroBanner`: always set title text; hide `#hero-logo` until meta arrives.
- `loadHeroTitleMeta`: if `heroLogoUrl(meta)` is non-empty, set `heroLogo.src` via `imageProxyService.getProxyUrl(url)` (or the URL if already proxied — `/meta` returns proxy URLs like backdrop). Show logo, hide or keep title as sr-only. Prefer: show logo, `heroTitle.hidden = true`. If no logo, `heroTitle.hidden = false`, hide logo.

## 9. Search icon

Replace 🔍 in `index.html` `#search-toggle-btn` with a 24×24 SVG magnifying glass (`aria-label="Search"` stays). No emoji.

## 10. See all label

Keep the button text **See all** (CSS already appends ` >`). Do not change to "Explore All >".

## 11. Integration tests

`tests/unit/netflix-shell-integration.test.cjs` line ~342 expects `.search-overlay` `z-index: 1300`. Update to `900` (Task 11 moved the overlay under the nav).

Add qa-main-fixes assertions:
- `createHoverCard` imported
- `LOAD_SUPERSEDED` referenced
- `positionPersistLocked = false` inside `closeVideoOverlay`
- `seek-percent` / `toggle-help` / `next-episode` cases in `handleAppKeydown`
- `hideHero` / `my-list-grid` in `applyMyListBrowseView`
- `escapeHtml` quotes `&quot;`

## 12. Do not

- Do not rewrite renderContentGrid entirely (optional: swap emoji placeholder for `contentCardHtml` only if tests still pass).
- Do not commit.
- Do not edit CSS files.

Run:
```
node --test tests/unit/qa-main-fixes.test.cjs tests/unit/netflix-shell-integration.test.cjs tests/unit/browse-shell-ux.test.cjs tests/unit/netflix-browse-integration.test.cjs
```

Fix any failures you caused.
