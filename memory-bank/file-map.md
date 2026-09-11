# File Map

## Root Level

| File | Purpose |
|------|---------|
| `server.js` | Express backend — auth, token mgmt, API routes, stream proxy |
| `package.json` | npm config (name: `iptv-web-player`, version: 1.0.0) |
| `vite.config.js` | Vite config with API proxy (default 5173 -> 3000; `VITE_API_TARGET` override). `dev:local` prefers 3001. |
| `scripts/dev-local.cjs` | Local stack: reuse/start Express, kill stale Vite, bind 5173 |
| `render.yaml` | Render.com blueprint for deployment |
| `.nvmrc` | Node.js version (`20.18.3`) |
| `index.html` | HTML entry point (served by Vite/dev or Express) |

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
| `vod-list-cache.js` | 5-min LRU for `/api/vod/:categoryId` pages (`${categoryId}:${page}:${sortby}:${search}`), `structuredClone` on read, `X-Cache` status |

## Frontend Source (`src/`)

### Main
| File | Purpose |
|------|---------|
| `main.js` | App entry point, `IPTVApp` class (main + hero VideoPlayer; the mini player is a static resume card). Tile/row HTML (`contentCardHtml` / `contentRowHtml`), home-row reconciler glue (`syncHomeRows`/`loadHomeCategory` over `utils/home-rows.js`), Live TV sentinel auto-paging (`syncLiveChannelRows`), hero render guard. ~4.9k lines — next split candidates: Live row sync, search overlay. |
| `config.js` | Frontend config constants, feature flags |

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
| `title-clean.js` | Strip `(English)` / quality tags before rating lookup |
| `watch-status.js` | Watched vs Continue Watching thresholds + poster badge helper (ESM twin of `services/watch-status.js`) |

### Styles (`src/styles/`)
| File | Purpose |
|------|---------|
| `variables.css` | CSS custom properties (colors, spacing) |
| `base.css` | Base reset and typography |
| `layout.css` | Layout styles (header, sidebar, grid) |
| `components.css` | Component styles (cards, buttons, tabs) |
| `video.css` | Video player styles |
| `responsive.css` | Responsive breakpoints |
| `index.css` | Imports all style files |

## Build Output (`dist/`)

Production build output from `npm run build`. Served by Express when `NODE_ENV=production`.

## Databases (`db/`)

| File | Purpose |
|------|---------|
| `series.db` | SQLite for series hierarchy cache |
| `ratings.db` | SQLite for IMDB ratings cache |
| `subtitles.db` | SQLite for subtitle VTT content cache |
| `catalog.db` | SQLite EN/HI VOD catalog log (recs) |

Each has `-shm` and `-wal` journal files.

## Static Assets

| File/Directory | Purpose |
|----------------|---------|
| `public/` | Static files served in dev mode |
| `pentest/` | Security testing scripts |
| `packaging/windows-portable/` | Windows portable zip builder |

## Documentation (root .md files)

| File | Purpose |
|------|---------|
| `README.md` | Main project documentation |
| `DEPLOYMENT.md` | Render.com deployment guide |
| `CACHING-GUIDE.md` | Caching strategy documentation |
| `SERIES-HANDLING.md` | Series implementation details |
| `QUICK-SERIES-GUIDE.md` | User guide for series features |
| `SUBTITLE-SETUP.md` | Subtitle service configuration |
| `REFACTORING.md` | Refactoring notes |
| `FRONTEND-SERIES-FIX.md` | Frontend series bug fixes |

## Test/Debug Scripts (root)

| File | Purpose |
|------|---------|
| `comprehensive-ui-test.js` | Full UI test with Puppeteer |
| `final-ui-check.js` | UI verification script |
| `inspect-ui.js` | UI inspection script |
| `verify-ui.js` | UI verification |
| `ui-inspection-report.json` | UI inspection results |
| `ui-test-focused-report.json` | Focused test results |

## Key Dependencies (`package.json`)

**Dependencies:**
- `express` ^4.18.2 - Web framework
- `node-fetch` ^2.6.7 - HTTP client
- `hls.js` ^1.5.3 - HLS video playback
- `swiper` ^11.0.5 - Carousel component
- `better-sqlite3` ^11.8.1 - SQLite bindings
- `dotenv` ^16.6.1 - Environment variable loading

**Dev Dependencies:**
- `vite` ^5.0.0 - Build tool
- `puppeteer` ^24.34.0 - Browser automation for tests
