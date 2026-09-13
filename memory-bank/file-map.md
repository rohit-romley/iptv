# File Map

## Root Level

| File | Purpose |
|------|---------|
| `server.js` | Express backend — auth, token mgmt, API routes, stream proxy |
| `package.json` | npm config (name: `iptv-web-player`, version: 1.0.0) |
| `vite.config.js` | Vite config with API proxy (default 5173 -> 3000; `VITE_API_TARGET` override). `dev:local` prefers 3001. |
| `scripts/dev-local.cjs` | Local stack: reuse/start Express, kill stale Vite, bind 5173 |
| `render.yaml` | Render.com blueprint for deployment |
| `electron-builder.yml` | Electron packaging (targets, `asarUnpack` for native modules + `services/`) |
| `.nvmrc` | Node.js version pin |
| `index.html` | HTML entry point (served by Vite/dev or Express) |
| `AGENTS.md`, `CLAUDE.md` | Agent contract + pointer; children: `services/AGENTS.md`, `src/AGENTS.md`, `electron/AGENTS.md` |
| `.cursor/rules/` | Process rules (index in `.cursor/rules/README.mdc`) |

## Server Services (`services/`)

| File | Purpose |
|------|---------|
| `rating-service.js` | OMDb/TMDB rating fetching with caching |
| `rating-cache.js` | SQLite cache for ratings (`db/ratings.db`) |
| `title-clean.js` | CJS `cleanTitleForApi` / `isGarbageRatingTitle` (shared with rating + matcher) |
| `title-matcher.js` | Partial-title + year matcher for catalog ↔ TMDB |
| `tmdb-client.js` | TMDB search / trending / discover helpers + catalog intersect |
| `catalog-lang.js` | EN/HI language detect + adult/CAM filter (category title or Cam quality tag on item name) |
| `catalog-cache.js` | SQLite catalog log (`db/catalog.db`) + watch_events + rec_cache (`syncWatchEvents` / remove / `clearRecCache`) |
| `watch-status.js` | Shared 30% / two-episode watched rules vs 5s Continue Watching |
| `catalog-sync.js` | Incremental / cold / full EN/HI portal sync + scheduler |
| `dev-listen.js` | `/health` probe, reuse-or-next-port for `dev:local` / `node server.js` |
| `ratings-enrich.js` | Batch `getRating` for watched + rec candidates only (concurrency ~3); `lookupCachedRatings` for cache-only list paint |
| `rec-engine.js` | Deterministic + optional LLM rerank Home recommendation rows |
| `vod-sort.js` | Allowlisted Stalker `sortby` + added-only re-sort |
| `openrouter/` | Free OpenRouter client + `rerankCandidates` for Home rec polish |
| `series-cache.js` | SQLite cache for series hierarchy (`db/series.db`) |
| `subtitle-service.js` | OpenSubtitles API client |
| `subtitle-cache.js` | SQLite cache for subtitle VTT content (`db/subtitles.db`) |
| `portal-scheduler.js` | `createPortalScheduler({ minSpacingMs })` — serialises portal calls with a hard ≥500 ms gap between starts (injectable `now`/`sleep`) |
| `vod-link-cache.js` | Tokenised VOD/episode URL cache (200 s, pin in key, in-flight dedupe, `_refresh` bypass, 10-min file-list cache, `dropAllStreams()` on any token mint) |
| `vod-list-cache.js` | Stale-while-revalidate LRU for `/api/vod/:categoryId` pages (`${categoryId}:${page}:${sortby}:${search}`): fresh 5 min → `HIT`, ≤ 30 min → `STALE` + one background refetch, else `MISS`; `refresh(key, producer)` forced, `peek(key)`; also backs `getCategories()` (30 min / 24 h) |
| `vod-manifest-fetch.js` | `fetchManifestWithRetry({ fetchImpl, buildUrl, invalidate, timeoutMs, … })` — AbortController-bounded upstream manifest fetch; 401/403/timeout/network error → invalidate cached URL, re-mint token, retry once; 404/5xx returned as-is; `streamBaseOf(url)` for manifest rewriting against the URL actually fetched |
| `vod-warm.js` | `startVodCacheWarmer({ getCategories, refreshVodList, refreshMostWatched, isSkippedCategory })` — every 240 s force-refreshes Most Watched + page 1 (`added`) of every non-adult/CAM category (≈ 60–75 s through the scheduler, overlap guard); `VOD_WARM_CACHE=false` disables |
| `vod-item.js` | `catalogRowToVodItem(row)` (catalog `vod_items` row → portal-shaped tile item) + `handleVodItemRequest(catalogCache)` Express handler for `GET /api/vod/item/:id` (deep-link resolution) |
| `title-meta.js` | TMDB title metadata for the detail modal / hero: strict matching via `title-matcher`, one detail call with `append_to_response`, `similar` mapped onto playable catalog rows + same-category padding, tmdb_id write-back, `TmdbUnavailableError` |
| `title-meta-cache.js` | SQLite `db/meta.db` (WAL) for `/meta` + `/meta/season/:n` payloads: found 7 d, not-found 1 d, in-flight dedupe, stale-found-on-error |
| `image-allowlist.js` | `/api/image` host allow-list: portal host + `image.tmdb.org`, `img.youtube.com`, `i.ytimg.com` |
| `db-path.js` | `resolveDbDir` / `resolveDbPath`: `DB_DIR` or `db/`, redirected to the per-user data dir when inside `app.asar` |
| `remote-commands.js` | TV remote command queue + playback status (allow-listed command types/actions, sanitised payloads, capped) |
| `tv-debug-log.js` | In-memory ring of receiver debug log entries (`addLog` / `getLogs` / `clearLogs`, sanitised and capped) |

## Frontend Source (`src/`)

### Main
| File | Purpose |
|------|---------|
| `main.js` | App entry point, `IPTVApp` class (main + hero VideoPlayer; the mini player is a static resume card). Tile/row HTML (`contentCardHtml` / `contentRowHtml`), home-row reconciler glue (`syncHomeRows`/`loadHomeCategory` over `utils/home-rows.js`), Live TV sentinel auto-paging (`syncLiveChannelRows`), hero render guard, detail-modal wiring (`setupDetailModal`, `openTitleById` → local chain → `/api/vod/item/:id`), hash-router glue (`onTab`/`onCategory`/`onSearch`/`onTitle`), player-chrome wiring, playback error toasts. ~6.2k lines — next split candidates: Live row sync, search overlay, VOD play flow. |
| `config.js` | Frontend config constants, feature flags |

### UI (`src/ui/`) — DOM-owning modules, no network/storage; everything arrives via callbacks
| File | Purpose |
|------|---------|
| `detail-modal.js` | Netflix-style title detail sheet (`#detail-overlay`, `.dm-*`): hero backdrop/logo + inline YouTube trailer toggle, Play/Resume, My List (`.dm-list`), Watched toggle, season picker + episode list with TMDB stills, More Like This grid, overview clamp + More, current-episode highlight, focus trap, Escape (trailer first), `__unresolved` disables actions while a deep link resolves |
| `player-chrome.js` | Player chrome on `#video-overlay`: auto-hide, click-to-toggle, skip zones, persisted volume, pause title card, `#player-help`, speed menu, LIVE pill, next-up **Watch credits** |
| `hover-card.js` | 400 ms Netflix jaw popover (`#hover-card`) on `.content-card`; disabled when `canHover()` is false; never starts a stream |
| `router.js` | Hash router: `#/home|movies|series|my-list|live`, `#/category/<id>`, `#/search/<q>`, `?title=<id>&play=1` deep links; `parseHash`/`buildHash`/`startRouter` with popstate handling |
| `nav.js` | Top nav: transparent-over-hero → `is-solid` on scroll, Categories dropdown grouped English/Hindi/Other (keyboard operable) |
| `toast.js` | Toast stack (bottom-right, bottom-centre on mobile) with optional `action` button (My List Undo), aria-live region |

### Services (`src/services/`)
| File | Purpose |
|------|---------|
| `api.js` | API client for all `/api/*` endpoints |
| `video-player.js` | HLS.js wrapper class; bounded 403 token-refresh window (3 / 90 s, cleared by fragment load), settle debounce, error pill + Retry (`retryLastSource`) |
| `image-proxy.js` | Image loading via `/api/image` |
| `storage.js` | localStorage wrapper (watch history, my list, playback positions) |
| `continue-watching.js` | Continue Watching row from playback catalog + in-progress positions (not taste history); tile meta `S1 · E3 · NN min left`, `progressPct`; `stripLegacyCategorySuffix` cleans old ` - ENGLISH | CATEGORY` names on read |
| `subtitle-manager.js` | Subtitle UI management (CC button via `showButton`, track element, offset controls) |
| `rating-service.js` | Frontend rating display |
| `playback-errors.js` | `PLAYBACK_MODES`, `PLAYBACK_ERROR_CODES`, `PlaybackError`, `normalizePlaybackError` shared by the player and the engine |
| `playback-engine.js` | `PlaybackEngine`: native (Electron `window.electronAPI` → mpv) vs fallback (HLS.js) mode switching |
| `playback-engine-manager.js` | Canonical `PLAYBACK_STATES` / `PLAYBACK_ENGINE_ERROR_CODES` and the telemetry envelope used by the Electron contract tests |

### State (`src/state/`)
| File | Purpose |
|------|---------|
| `store.js` | Central state store |
| `channels.js` | Channel state management |
| `vod.js` | VOD state management |

### Utils (`src/utils/`)
| File | Purpose |
|------|---------|
| `dom.js` | DOM helpers: `qs`, `qsa`, `copyToClipboard`, `debounce` |
| `title-clean.js` | `cleanTitleForApi` / `isGarbageRatingTitle` for OMDb/TMDB queries |
| `logger.js` | Structured logging with categories and timers; persists only last 50 WARN+ entries, debounced |
| `swiper-manager.js` | Swiper carousel facade: `initializeSwipers()`/`destroyAll()` plus per-row `initializeSwiper(rowEl)`/`updateSwiper(rowEl)`/`destroySwiper(rowEl)`; `buildRowSwiperOptions()` (`slidesPerView: 'auto'` at every breakpoint, `preventClicks: false`, `threshold: 10`) |
| `swiper-registry.js` | Per-container Swiper registry (idempotent init, `update()` preserving translate, destroy) used by `swiper-manager.js` |
| `home-rows.js` | Pure home-row model: `homeRowSignature`, `visibleHomeGroups`, `planHomeRowSync` (insert/patch/remove/reorder plan), `applyHomeRowPlan`, `isStaleHomeLoad` |
| `live-paging.js` | Pure Live TV paging helpers (reuse loaded pages, append-by-genre plan, sentinel state) |
| `hero-text.js` | Hero copy (`heroMetaText`, `heroDescriptionText`, `heroGenreLine`) + `createHeroRenderGuard` (token so slow rating fetches cannot overwrite a newer hero) |
| `swiper-row-wheel.js` | Wheel/trackpad mapping + `applySwiperRowWheel` (`forceToAxis: true`, axis lock; vertical wheel does not pan the row) |
| `keyboard-shortcuts.js` | Browse/player key resolver (Esc, F fullscreen, Space, arrow seek) |
| `my-list-view.js` | My List tab tiles and count |
| `next-episode.js` | Next-episode picker (`pickNextEpisode` / `firstEpisode`); number order, not list order |
| `player-title.js` | Player overlay title (movie vs episode) + `formatPlaybackTime` (`m:ss` / `h:mm:ss`) |
| `vod-click.js` | Search/catalog vs season/episode click routing (`toSeasonTile` / `toEpisodeTile`) |
| `catalog-filters.js` | Movies/Series/Home tab filters, adult/CAM item check (`ADULT_RE` incl. 18+/xxx/porn/erotic, mirrored in `services/catalog-lang.js`), `formatCategoryRowTitle` → `Title Case · Language` (ALL-CAPS input only), `interleaveHomeCategories` (8 EN/HI rows), See-all visibility, live genre labels |
| `vod-cache.js` | VOD list cache plan (`useCache=false` → network), home-row patch, title counts, hydrate-from-cache, refresh-paint gating |
| `vod-sort-ui.js` | See-all sort helpers: portal `sortby` URL, cache key `${categoryId}:${sort}`, persist last sort, one retry + dead-proxy copy |
| `remote-poll.js` | TV remote `/api/remote/events` backoff; stop after 3 missing-endpoint (404/405/501) failures |
| `most-watched.js` | Home Most Watched row (`sortby=top` on all VOD; adult, CAM category, and Cam-tagged titles filtered) |
| `watch-status.js` | Watched vs Continue Watching thresholds + poster badge helper (ESM twin of `services/watch-status.js`) |
| `display-title.js` | `parseDisplayTitle` / `displayTitle(item)`: strips `(English)`, `(4K)`, ` - HINDI | DUBBED SERIES` suffixes into `{ title, language, quality, year }` for tiles, modal, toasts, player |
| `detail-meta.js` | Pure helpers for the detail modal: `mergeEpisodeMeta` (portal episodes × TMDB by number), resume/progress state, meta line, cast/genre lines, `similarTiles` |
| `search-results.js` | Search overlay ranking/grouping (`rankSearchResults`, `groupByKind`), summary line, recent-searches list (`pushRecentSearch`, capped) |
| `top10.js` | Top 10 row helpers: `top10Items`, `rankBadgeHtml`, `is-top10` row flag (styled by `top10.css`) |
| `live-tiles.js` | 16:9 live channel card: initials fallback on deterministic hue (≈95 % of channels ship without a logo), now-playing line |

### Styles (`src/styles/`)
| File | Purpose |
|------|---------|
| `variables.css` | CSS custom properties (colors, spacing) |
| `base.css` | Base reset and typography |
| `layout.css` | Layout styles (header, sidebar, grid) |
| `components.css` | Component styles (cards, buttons, tabs) |
| `video.css` | Video player styles; overlay player is full-bleed (`width/height: 100%`, no aspect-ratio cap) with top/bottom scrims on `.video-overlay-player::before/::after` |
| `player-chrome.css` | Auto-hide chrome, skip-zone flashes, pause title card, `#player-help`, speed menu, LIVE pill, Watch credits |
| `hover-card.css` | Delayed jaw popover (`#hover-card`, z-index 1100) + poster art |
| `detail-modal.css` | `.dm-*` detail sheet: hero, trailer iframe, action buttons, episode list, More Like This grid, mobile sheet layout |
| `nav.css` | Transparent→solid nav, Categories dropdown |
| `toast.css` | Toast stack + action button |
| `top10.css` | Outlined rank numerals for the Top 10 row |
| `live.css` | 16:9 live tiles + initials fallback |
| `responsive.css` | Responsive breakpoints (mobile nav pinned by `tests/unit/css-mobile-nav.test.cjs`) |
| `index.css` | Imports all style files |

## Electron (`electron/`)

| File | Purpose |
|------|---------|
| `main.js` | Desktop main process: single-instance lock, `config.json` discovery, free-port pick, in-process `server.js`, window |
| `preload.js` | `window.electronAPI` bridge (pinned by `tests/integration/preload-contract.test.cjs`) |
| `native-playback.js` | mpv discovery (`MPV_PATH` then platform candidates), spawn, IPC socket, typed errors |
| `native-playback-manager.js` | State machine around native playback attempts and fallback |
| `native-playback-errors.js` | `NativePlaybackError` + `NativePlaybackErrorCode` |
| `build/embed-config.js` | Writes `config.json` from `.env` for packaging |
| `build/verify-config.js` | Rejects missing keys / placeholder values before packaging |
| `build/rebuild-native-modules.js` | `@electron/rebuild` for `better-sqlite3` |
| `build/installer.nsh` | NSIS installer include |

## Scripts (`scripts/`)

| File | Purpose |
|------|---------|
| `dev-local.cjs` | Local stack: reuse/start Express (prefers `:3001`), kill stale Vite, bind `:5173` |
| `build-electron.js` | electron-builder wrapper (`--platform win|mac|linux`) |
| `start-tv-server.sh` | Builds if `dist/` is missing, prints TV / remote / debug URLs, runs `npm start` in production mode |

## Tests (`tests/`)

| Path | Purpose |
|------|---------|
| `unit/` | `node:test` suites (`*.test.cjs`); the gate via `npm run test:unit` |
| `integration/` | Suites that load `server.js` or Electron modules; run with `CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false` |
| `helpers/load-cjs-with-mocks.cjs` | Load a CJS module with selected `require`s replaced |
| `helpers/docs-contract.cjs` | Freshness-gate helpers used by `unit/docs-contract.test.cjs` |

## Build Output (`dist/`)

Production build output from `npm run build`. Served by Express when `NODE_ENV=production`. Tracked in git, so a rebuild dirties the tree.

## Databases (`db/`)

| File | Purpose |
|------|---------|
| `series.db` | SQLite for series hierarchy cache |
| `ratings.db` | SQLite for IMDB ratings cache |
| `subtitles.db` | SQLite for subtitle VTT content cache |
| `catalog.db` | SQLite EN/HI VOD catalog log (recs, `tmdb_id` write-back, `/api/vod/item/:id`) |
| `meta.db` | SQLite TMDB title/season metadata cache for `/api/vod/:id/meta*` (found 7 d, not-found 1 d) |

Each has `-shm` and `-wal` journal files. Never commit or hand-edit `db/*.db`.

## Static Assets

| File/Directory | Purpose |
|----------------|---------|
| `public/` | Static files served in dev mode |
| `pentest/` | Security testing scripts |
| `packaging/windows-portable/` | Windows portable zip builder |

## Documentation (root .md files)

`README.md`, `DEPLOYMENT.md`, and `SUBTITLE-SETUP.md` are user-facing setup docs. The remaining root `*.md` files (`ls *.md`) are historical implementation notes from the first series/caching/token work; durable knowledge from them lives in this memory bank. Do not add new root markdown (`.cursor/rules/05-documentation-management.mdc`).

## Legacy UI Scripts (root)

Puppeteer scripts (`comprehensive-ui-test.js`, `final-ui-check.js`, `final-ui-verification.js`, `focused-ui-test.js`, `inspect-ui.js`, `verify-ui.js`) and their reports/screenshots are not part of any gate; the browser check for agent work is `.cursor/rules/06-browser-testing.mdc`.

## Key Dependencies (`package.json`)

Runtime: `express` (server), `node-fetch` v2 (server HTTP), `better-sqlite3` (SQLite), `dotenv` (`.env`), `hls.js` (player), `swiper` (rows). Dev: `vite` + `@vitejs/plugin-legacy` (build), `electron` + `electron-builder` + `@electron/rebuild` (desktop), `cross-env`, `terser`, `puppeteer` (legacy root UI scripts only). Versions: read `package.json`; adding one follows `AGENTS.md` → Dependencies.
