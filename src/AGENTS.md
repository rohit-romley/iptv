# src — AGENTS.md

## Purpose
The Vite-built, vanilla-JS (ESM) frontend: Netflix-style browse shell, detail modal, HLS player, TV-remote receiver mode, and Electron-aware playback engine. Ships as modern chunks plus a legacy `chrome 56` build for the TVIP box (`vite.config.js`).

## Ownership
- Owns: `src/main.js` (`IPTVApp`), `src/config.js` (feature flags), `src/ui/` (DOM-owning modules), `src/services/` (API client, player, storage, subtitles, playback engine), `src/state/` (store, channels, vod), `src/utils/` (pure helpers), `src/styles/`, and `index.html`. Module purposes: `memory-bank/file-map.md` → Frontend Source.
- Does not own (see): `services/AGENTS.md` — the CJS twins and all server behaviour; `electron/AGENTS.md` — `window.electronAPI` implementation; `server.js` — the HTTP API the client consumes (`memory-bank/api-reference.md`).

## Local Contracts
- **Layering.** `src/ui/*` and `src/state/*` never call `fetch`; data arrives through `src/services/api.js`, `src/services/rating-service.js`, or `src/services/subtitle-manager.js`, with endpoint paths declared in `src/config.js` (`CONFIG.API`). `src/utils/*` modules are importable without a DOM (only `src/utils/logger.js` performs network I/O). Persistent keys are `iptv_*` and are declared once in `src/config.js` (`CONFIG.STORAGE`) / `src/services/storage.js`; new keys go there, not inline.
- **One `<video>` stream at a time.** The portal honours one stream token per account: no autoplaying tile trailers, no second HLS instance in the hover card (`src/ui/hover-card.js` never starts a stream), and the mini player is a static resume card (`ENABLE_MINI_PLAYER`).
- **403 handling** in `src/services/video-player.js`: token refresh capped per sliding window, cleared only by a fragment load, settle window after refresh, error pill + Retry on cap; a fatal 403 during `loadSource` waits for the refreshed manifest instead of rejecting (`tests/unit/video-player-403-loop.test.cjs`, `tests/unit/video-player-403-recovery.test.cjs`).
- **Modal-first tiles.** Clicking a poster opens `src/ui/detail-modal.js` — including a click on the hover-card art. Play is an explicit affordance (tile ▶, hover Play, modal Play/Resume, `?play=1` deep link). Unresolved deep links render the `__unresolved` skeleton and are never written to My List or history (`tests/unit/detail-modal.test.cjs`, `tests/unit/router.test.cjs`, `tests/unit/hover-card.test.cjs`).
- **Display titles.** Every visible title goes through `displayTitle()` / `parseDisplayTitle()` in `src/utils/display-title.js`; raw portal names are kept for API, search, rating, and subtitle calls (`tests/unit/display-title.test.cjs`).
- **Watched vs Continue Watching.** Thresholds live in `src/utils/watch-status.js` (ESM twin of `services/watch-status.js`); nothing is added to `iptv_watch_history` or sent as a `watch_events` upsert on click or play start. The hover jaw must not paint over the tile `.watched-badge` (transparent jaw + `opacity: 0` art; action bar stays dark) (`tests/unit/watch-status.test.cjs`, `tests/unit/watch-ux.test.cjs`, `tests/unit/hover-card.test.cjs`).
- **Adult/CAM** filtering on the client uses `src/utils/catalog-filters.js`; `ADULT_RE` mirrors `services/catalog-lang.js` byte-for-byte (`tests/unit/catalog-filters.test.cjs`).
- **Rows and carousels.** Home/category rows are reconciled by `src/utils/home-rows.js` and per-row Swiper instances in `src/utils/swiper-registry.js`; never `destroyAll()` on a row flush; `slidesPerView: 'auto'` at every breakpoint; no Swiper `FreeMode` (`applySwiperRowWheel` handles wheel input). The hover jaw must not capture poster clicks or row wheel (`pointer-events: none` on the jaw/art, `auto` only on action buttons; wheel hides the jaw) and must not add a second scale on top of `.content-card:hover` `scale(1.15)` (`tests/unit/home-rows.test.cjs`, `tests/unit/swiper-registry.test.cjs`, `tests/unit/swiper-row-wheel.test.cjs`, `tests/unit/hover-card.test.cjs`, `tests/unit/css-mobile-nav.test.cjs`).
- **Pinned CSS.** `src/styles/responsive.css` mobile nav, `src/styles/video.css` full-bleed overlay, and `src/styles/detail-modal.css` are asserted by `tests/unit/css-mobile-nav.test.cjs`, `tests/unit/css-player-fullbleed.test.cjs`, `tests/unit/css-detail-modal.test.cjs`. Changing those values is a contract change.
- **Keyboard and remote.** Shortcuts resolve through `src/utils/keyboard-shortcuts.js` and skip typing targets. Escape closes the subtitle modal before anything else, stops a playing trailer before closing the detail modal, and exits fullscreen before closing the player (`tests/unit/keyboard-shortcuts.test.cjs`, `tests/unit/subtitle-modal-escape.test.cjs`). Remote commands and receiver polling follow `src/utils/remote-poll.js` and `tests/unit/remote-frontend-contract.test.cjs`.
- **Feature flags** are declared once in `src/config.js` (`CONFIG.FEATURES`); new behaviour that changes the default experience gets a flag there.
- No new runtime dependency in `src/` without checking the legacy build target and chunk sizes (`AGENTS.md` → Dependencies).

## Work Guidance
- `src/main.js` is the largest file in the repo; add new behaviour as a module in `src/ui/` or `src/utils/` with a test, and wire it from `main.js`, rather than growing `IPTVApp` further.
- Tests for ESM modules use `await import('../../src/…')` with a hand-rolled `document` / `window` stub (see `tests/unit/hover-card.test.cjs`, `tests/unit/nav.test.cjs`); no jsdom, no real browser in unit tests.
- Every visible copy change or layout change is verified in the browser per `.cursor/rules/06-browser-testing.mdc`.

## Verification
- `npm run test:unit`; UI suites: `tests/unit/router.test.cjs`, `tests/unit/detail-modal.test.cjs`, `tests/unit/hover-card.test.cjs`, `tests/unit/nav.test.cjs`, `tests/unit/player-chrome.test.cjs`, `tests/unit/toast.test.cjs`, `tests/unit/netflix-shell-integration.test.cjs`, `tests/unit/netflix-browse-integration.test.cjs`, `tests/unit/qa-main-fixes.test.cjs`.
- Contract suites (never loosened): the CSS pins, the 403 suites, `tests/unit/catalog-filters.test.cjs`, `tests/unit/remote-frontend-contract.test.cjs`.
- Browser: `npm run dev:local` → `http://localhost:5173`; TV receiver mode `?tv=legacy`, remote UI `/remote`, TV logs `/tv-debug`.
