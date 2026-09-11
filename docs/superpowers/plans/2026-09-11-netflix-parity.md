# Netflix Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the IPTV web player's browse, detail, search, live and playback experience as close to Netflix web as the portal data allows, verified end-to-end in a real browser.

**Architecture:** New, independently testable modules under `src/ui/` and `src/utils/` plus a TMDB-backed title-metadata service on the Express side. `src/main.js` (IPTVApp) remains the composition root; it is edited only by the two sequential integration tasks (F1, F2). Spec: `docs/superpowers/specs/2026-09-11-netflix-parity-design.md`.

**Tech Stack:** Node 20 / Express 4, better-sqlite3, node-fetch v2, vanilla ES modules + Vite 5, HLS.js, Swiper 11, node:test (`.cjs`).

## Global Constraints

- Repo: `/Users/rohitromley/IPTV/iptv-proxy`, branch `feat/netflix-parity`. Commit per task with a conventional message. Never touch `dist/`, `.env`, `db/*.db`.
- Tests: `node --test tests/unit/<file>.test.cjs` per file; full suite `npm run test:unit` must stay green (baseline: all passing). Test files are CommonJS `.cjs`; ES modules are loaded with `await import('../../src/...')`; DOM is stubbed minimally as in `tests/unit/browse-shell-ux.test.cjs` (no jsdom dependency is installed — do not add dependencies).
- Frontend code is vanilla ES modules, 2-space indent, imports at the top of the file, no inline imports. Server code is CommonJS.
- Keep Chrome 56 (TVIP legacy) safe: no optional-chaining in CSS-critical paths is not a concern (Vite legacy plugin transpiles), but avoid `aspect-ratio` as the only sizing mechanism (use padding-bottom fallback) and avoid `:has()`.
- Every user-visible string in English, sentence case, no emoji in new UI (icons via inline SVG or text glyphs already used: `▶ + ✓ ℹ ✕`).
- Design tokens from `src/styles/variables.css` (`--accent`, `--bg-dark`, `--text`, `--text-dim`, `--transition-base`, …). Netflix look: `#141414` surfaces, white text, `border-radius: 4px` buttons, hover scale via `transform` only.
- Portal rules (from `AGENTS.md`): every portal request goes through the existing `apiRequest` / portal scheduler; TMDB via `services/tmdb-client.js` `tmdbGet`; never use `results[0]` blindly — use `title-matcher`.
- Never introduce a second `<video>` that streams (one stream token per account).
- Exclusive file ownership per task in a wave is binding. If you need a change in a file you do not own, write the request into your report under "Needs from other task" and stop short of editing it.

## File map

| Path | Task | Responsibility |
|------|------|----------------|
| `services/title-meta.js`, `services/title-meta-cache.js`, `services/vod-warm.js`, `server.js`, `tests/unit/title-meta*.test.cjs`, `tests/unit/vod-warm.test.cjs`, `tests/unit/image-proxy-allowlist.test.cjs` | A | TMDB metadata endpoints, image allow-list, cache warmer |
| `src/ui/player-chrome.js`, `src/styles/player-chrome.css`, `tests/unit/player-chrome.test.cjs` | B | Player chrome behaviours |
| `src/ui/detail-modal.js`, `src/utils/detail-meta.js`, `src/styles/detail-modal.css`, `tests/unit/detail-modal.test.cjs`, `tests/unit/detail-meta.test.cjs` | C | Title modal |
| `src/ui/toast.js`, `src/ui/router.js`, `src/ui/nav.js`, `src/utils/display-title.js`, `src/styles/nav.css`, `src/styles/toast.css`, `tests/unit/toast.test.cjs`, `tests/unit/router.test.cjs`, `tests/unit/nav.test.cjs`, `tests/unit/display-title.test.cjs` | D | Shell primitives |
| `src/utils/live-tiles.js`, `src/utils/search-results.js`, `src/utils/top10.js`, `src/styles/live.css`, `src/styles/top10.css`, `tests/unit/live-tiles.test.cjs`, `tests/unit/search-results.test.cjs`, `tests/unit/top10.test.cjs` | E | Live / search / Top 10 helpers |
| `src/main.js`, `index.html`, `src/styles/components.css`, `src/services/api.js`, `src/state/vod.js`, `src/services/storage.js`, `src/services/continue-watching.js`, `tests/unit/netflix-browse-integration.test.cjs` | F1 | Browse integration (modal, hero, tiles, toasts, CW remove, My List empty) |
| `src/main.js`, `index.html`, `src/styles/layout.css`, `src/styles/responsive.css`, `src/styles/video.css`, `src/utils/keyboard-shortcuts.js`, `tests/unit/netflix-shell-integration.test.cjs` | F2 | Player / nav / router / live / search integration |

`src/styles/index.css` already imports the six new stylesheets (coordinator pre-created empty files). Do not edit `index.css`.

## Parallel Execution Map

Default execution: **parallel waves** via subagent-driven-development.

| Wave | Tasks | Depends on | Notes |
|------|-------|------------|-------|
| 1 | A, B, C, D, E | — | Fully independent exclusive files; no `main.js` edits |
| 2 | F1 | Wave 1 | Sole owner of `main.js` / `index.html` during the wave |
| 3 | F2 | F1 | Sole owner of `main.js` / `index.html` during the wave |
| 4 | Browser QA + fix agents (coordinator) | F2 | Fixes partitioned by file |
| 5 | Final whole-branch review, build, memory-bank | 4 | |

---

### Task A: TMDB title metadata service, image allow-list, VOD cache warmer

**Files:**
- Create: `services/title-meta.js`, `services/title-meta-cache.js`, `services/vod-warm.js`
- Modify: `server.js` (routes + image proxy allow-list + warmer boot)
- Test: `tests/unit/title-meta.test.cjs`, `tests/unit/title-meta-cache.test.cjs`, `tests/unit/vod-warm.test.cjs`, `tests/unit/image-proxy-allowlist.test.cjs`

**Exclusive files:** the files above.

**Parallel:** `wave: 1` · `depends_on: []` · `parallel_ok: true`

**Interfaces produced (consumed by C and F1):**

`GET /api/vod/:id/meta?title=<raw portal name>&year=<yyyy>&kind=movie|series|auto&category=<portal category title>` → HTTP 200 always:

```json
{
  "found": true,
  "tmdbId": 1396, "kind": "series", "imdbId": "tt0903747",
  "title": "Breaking Bad", "originalTitle": "Breaking Bad", "tagline": "…", "overview": "…",
  "backdrop": "/api/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw1280%2Fxxx.jpg",
  "poster": "/api/image?url=…w500…", "logo": null,
  "genres": ["Crime", "Drama"], "runtime": 47, "year": "2008", "certification": "TV-MA",
  "voteAverage": 8.9, "voteCount": 12000,
  "cast": [{ "name": "Bryan Cranston", "character": "Walter White", "profile": "/api/image?url=…w185…" }],
  "director": "Vince Gilligan", "creators": ["Vince Gilligan"],
  "numberOfSeasons": 5, "numberOfEpisodes": 62,
  "seasons": [{ "number": 1, "name": "Season 1", "episodeCount": 7, "poster": "/api/image?url=…w300…", "airDate": "2008-01-20" }],
  "trailerKey": "HhesaQXLuRY",
  "similar": [{ "id": "443355", "name": "Better Call Saul (English)", "screenshot_uri": "/stalker_portal/screenshots/…jpg", "year": "2015", "category_id": "42", "category_title": "ENGLISH | SERIES", "kind": "series" }]
}
```

- `found:false` → `{ "found": false, "reason": "no_match"|"tmdb_unconfigured"|"cam" }` (200).
- `kind:auto` → prefer `tv` when `category` matches `/series|show|anime|web series/i`, else `movie`; fall back to the other type when the first has no confident match.
- `runtime` (min): movie `runtime`; series `episode_run_time[0]` or median of season-1 episode runtimes if available (may be `null`).
- `certification`: movie `release_dates` US `certification` (first non-empty), series `content_ratings` US `rating`; else `null`.
- `cast`: first 8 `credits.cast`; `director`: first crew with `job === 'Director'`; `creators`: `created_by[].name`.
- `trailerKey`: first `videos.results` with `site === 'YouTube'` and `type === 'Trailer'` (fall back `Teaser`), `official` preferred.
- `similar`: TMDB `recommendations.results` then `similar.results` (max 40 candidates) mapped to catalog rows via `catalogCache` — first by `tmdb_id`, then by `title-matcher` cleaned title + year against `vod_items` (use the `indexCatalogForMatch` helper from `services/title-matcher.js` and cache the index for 10 min). Drop adult/CAM (`services/catalog-lang.js` `isAdultCategoryTitle`/`isCamVodItem` or equivalents already exported there — read that file). If fewer than 6, pad with newest rows from the same `category_id` (excluding the title itself) up to 12 total. Each tile carries the portal fields the frontend tile renderer needs: `id, name, screenshot_uri (from vod_items.screenshot), year, category_id, category_title, kind`.
- Write back `catalogCache.setMatchIds(vodId, tmdbId, imdbId)` when matched (method exists — verify signature in `services/catalog-cache.js`).

`GET /api/vod/:id/meta/season/:number?title=&year=` → 200:

```json
{ "found": true, "tmdbId": 1396, "seasonNumber": 1, "name": "Season 1", "overview": "…", "poster": "/api/image?url=…",
  "episodes": [{ "number": 1, "name": "Pilot", "overview": "…", "still": "/api/image?url=…w300…", "runtime": 58, "airDate": "2008-01-20", "voteAverage": 8.3 }] }
```

Both endpoints: SQLite cache in `db/meta.db` (`title-meta-cache.js`, WAL, `title_meta(key TEXT PRIMARY KEY, vod_id TEXT, tmdb_id INTEGER, found INTEGER, payload TEXT, fetched_at INTEGER)`; TTL found 7 d, not-found 1 d; keys `title:<vodId>` / `season:<vodId>:<n>`; use `services/db-path.js` like the other caches for the path). In-flight dedupe per key. TMDB errors → serve stale cache if present, else `found:false, reason:'tmdb_error'` (200) without caching.

Image proxy (`/api/image`): keep the same-domain rule and additionally allow absolute URLs whose hostname is exactly `image.tmdb.org` or `img.youtube.com` / `i.ytimg.com`. For those hosts set `Cache-Control: public, max-age=86400, immutable`. Export the pure predicate as `isAllowedImageHost(hostname, portalHostname)` from a small helper you may place in `services/image-allowlist.js` (you own it) so it can be unit-tested.

`services/vod-warm.js`: `startVodCacheWarmer({ getCategories, getMostWatched, getVodList, isSkippedCategory, intervalMs = 240000, initialDelayMs = 3000, logger = console, setTimeoutFn, clearTimeoutFn })` → `{ stop(), runOnce() }`. `runOnce()` awaits `getCategories()`, then `getMostWatched()`, then `getVodList(categoryId, 1, 'added')` for every category where `!isSkippedCategory(category)` and `category.id !== '*'`, sequentially, swallowing and logging per-item errors, and returns `{ warmed, failed, ms }`. Schedule: first run after `initialDelayMs`, then every `intervalMs`; overlapping runs are skipped. In `server.js`, boot it after listen when `process.env.VOD_WARM_CACHE !== 'false'`; `isSkippedCategory` = adult (`censored`/adult title regex from `services/catalog-lang.js`) or CAM. Log one line per run: `[VOD WARM] warmed N categories in X ms (F failed)`. Wire `getVodList`/`getMostWatched` to the same functions the routes use so results land in `vod-list-cache`.

- [ ] Step 1: Read `server.js` routes for `/api/vod/most-watched`, `/api/vod/:categoryId`, `/api/image`, `services/tmdb-client.js`, `services/title-matcher.js`, `services/catalog-cache.js`, `services/vod-list-cache.js`, `services/db-path.js`.
- [ ] Step 2: TDD `title-meta-cache.js` (temp db file in `os.tmpdir()`; TTL behaviour; not-found TTL).
- [ ] Step 3: TDD `title-meta.js` with an injected `tmdbGet` stub (movie mapping, series mapping incl. seasons and certification, `similar` mapping through an injected catalog stub, `kind:auto` selection, CAM → `found:false`).
- [ ] Step 4: TDD `vod-warm.js` with fake timers (order of calls, skip adult/CAM/`*`, overlapping-run guard, error isolation).
- [ ] Step 5: TDD `isAllowedImageHost`.
- [ ] Step 6: Wire routes + allow-list + warmer boot in `server.js`; keep `/api/vod/:id/meta` **before** `/api/vod/:categoryId` route registration order issues in mind (Express matches `/api/vod/:id/meta` only with the extra segment, so it is safe, but register it before `/api/vod/:seriesId/seasons` for clarity).
- [ ] Step 7: Smoke: `PORT=3011 CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false node server.js &` then `curl 'localhost:3011/api/vod/100611/meta?title=Wentworth%20(English)&year=2021&kind=series'` and `.../meta/season/1`; confirm `curl -I 'localhost:3011/api/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw92%2Fx.jpg'` returns a 200/404 from TMDB (not 403). Kill the smoke server.
- [ ] Step 8: `npm run test:unit`; commit `feat(server): TMDB title metadata endpoints, image allow-list, VOD cache warmer`.

---

### Task B: Player chrome module

**Files:**
- Create: `src/ui/player-chrome.js`, `tests/unit/player-chrome.test.cjs`
- Modify: `src/styles/player-chrome.css` (pre-created empty)

**Exclusive files:** the files above.

**Parallel:** `wave: 1` · `depends_on: []` · `parallel_ok: true`

**Interface produced (consumed by F2):**

```js
export function createPlayerChrome({
  overlay,          // #video-overlay element
  video,            // #video-player-overlay
  transport,        // #video-transport
  seekInput,        // #video-seek (range input)
  controlsRow,      // .video-transport-row (speed button is inserted before the fullscreen button inside it)
  fullscreenButton, // #video-fullscreen
  onTogglePlay,     // () => void
  onToggleFullscreen,
  onNextEpisode,    // () => void
  formatTime,       // (seconds) => string   (main passes formatPlaybackTime)
  storage = window.localStorage,
  idleMs = 3000,
  documentRef = document,
  windowRef = window,
}) → {
  setLive(isLive),            // toggles overlay.classList 'is-live'
  setPaused(isPaused),        // paused → controls stay visible (removes 'chrome-idle')
  setBuffering(isBuffering),  // manual override; module also listens to video waiting/playing
  flash(kind),                // 'play'|'pause'|'forward'|'back'|'mute'|'unmute'  → .player-flash animates once
  showNextUpCountdown({ title, seconds = 10 }), // returns { cancel() }; calls onNextEpisode when it reaches 0 or Play now
  hideNextUpCountdown(),
  wake(),                     // show controls, restart idle timer
  destroy(),
}
```

Behaviour:
1. Idle: after `idleMs` with no `mousemove`/`keydown`/`touchstart`/`click` on `overlay`, and the video is playing (not paused, not ended), add class `chrome-idle` to `overlay`. Any activity removes it and restarts the timer. When the pointer rests over `transport` or `.video-overlay-controls`, do not go idle. CSS for `.video-overlay.chrome-idle`: `.video-overlay-controls, .video-transport, .video-overlay-close { opacity: 0; pointer-events: none; transition: opacity .3s }` and `cursor: none` on the overlay and video.
2. Click on the `video` element itself (target === video, not controls) toggles play via `onTogglePlay` and `flash(paused ? 'play' : 'pause')` — evaluated *after* toggle using `video.paused`. Distinguish double-click: a second click within 250 ms cancels the pending single-click timer and calls `onToggleFullscreen()`.
3. Flash: a centred `.player-flash` element (created lazily inside `overlay`) receives `data-kind` and class `is-animating` for 600 ms (CSS keyframes scale 1→1.4, fade out). Glyphs: play ▶, pause ❚❚, forward `10»`, back `«10`, mute/unmute use inline SVG speaker icons.
4. Buffering: `.player-spinner` (CSS ring) shown 300 ms after `waiting`/`seeking`/`stalled` if still not `playing`; hidden on `playing`/`canplay`/`seeked`/`pause`. `setBuffering(bool)` forces.
5. Seek tooltip: on `mousemove` over `seekInput`, compute `pct = (clientX - rect.left) / rect.width` clamped 0–1, time `= pct * (video.duration || 0)`, position `.video-seek-tooltip` (created lazily inside `transport`) at `left: pct*100%` with text `formatTime(time)`; hide on `mouseleave`. Skip when `is-live`.
6. Speed menu: insert `<button type="button" id="video-speed" class="video-transport-btn video-speed-btn" aria-haspopup="true" aria-expanded="false" title="Playback speed">1×</button>` before `fullscreenButton` in `controlsRow`, and a `.video-speed-menu` popover (role `menu`, items 0.5, 0.75, 1, 1.25, 1.5, 2 as `button role="menuitemradio" aria-checked`). Selecting sets `video.playbackRate`, label `${rate}×` (`1×` shows as `1×`), persists `localStorage.iptv_playback_rate`, applies the stored rate on `loadedmetadata`. Menu open = not idle. Click outside / Esc closes the menu (Esc handled by listening on `documentRef` keydown while open, `stopPropagation` so the overlay's Esc does not close the player).
7. Live: `setLive(true)` → `is-live` on overlay; CSS hides `.video-transport-progress`, `#video-skip-back`, `#video-skip-forward`, `.video-speed-btn` and shows `.player-live-pill` ("LIVE", red dot) inside `.video-time-group` (created lazily).
8. Next-up: `.player-next-up` card bottom-right: kicker "Next episode", title, ring countdown text `Playing in 10…`, buttons `Play now` (calls `onNextEpisode()` immediately) and `Cancel`. Countdown ticks every 1 s using `windowRef.setTimeout`; at 0 → `onNextEpisode()`. Returns `{ cancel }`. Only one at a time.
9. `destroy()` removes all listeners and created elements.

Unit tests use a tiny fake DOM (objects with `classList` Set semantics, `addEventListener` maps that the test can `dispatch`, `getBoundingClientRect`) and fake timers via injected `windowRef.setTimeout`/`clearTimeout` — follow the stub pattern of existing tests. Cover: idle add/remove, paused never idles, single vs double click, speed persistence, next-up countdown reaching zero and cancel, live hides tooltip.

- [ ] Steps: read `index.html` `#video-overlay` markup and `src/styles/video.css` transport rules → write failing tests → implement → CSS → `npm run test:unit` → commit `feat(player): chrome module (auto-hide, click toggle, flash, spinner, seek tooltip, speed, next-up)`.

---

### Task C: Detail modal module

**Files:**
- Create: `src/ui/detail-modal.js`, `src/utils/detail-meta.js`, `tests/unit/detail-modal.test.cjs`, `tests/unit/detail-meta.test.cjs`
- Modify: `src/styles/detail-modal.css` (pre-created empty)

**Exclusive files:** the files above.

**Parallel:** `wave: 1` · `depends_on: []` · `parallel_ok: true`

**Interfaces consumed:** Task A `/meta` and `/meta/season/:n` JSON (see Task A; the modal receives it through callbacks — it never fetches directly).

**Interface produced (consumed by F1):**

```js
// src/utils/detail-meta.js (pure)
export function formatRuntime(minutes) // 118 → '1h 58m', 47 → '47m', null → ''
export function buildMetaLine({ year, runtime, numberOfSeasons, rating, certification, quality }) // → ['2024','1h 58m','⭐ 7.2','PG-13','4K'] (drops empties; seasons → '3 Seasons' / '1 Season' instead of runtime for series)
export function pickNextUpEpisode({ seasons, episodesBySeason, progressBySeasonEpisode }) // → { season, episode, resume: bool } — last in-progress (5 s < pos < 90 %) episode, else first unwatched by (season_number, number), else first episode
export function playButtonLabel({ kind, progress, nextUp }) // 'Play' | 'Resume' | 'Play S1:E3' | 'Resume S1:E3'
export function mergeEpisodeMeta(portalEpisodes, tmdbEpisodes) // by numeric episode number → [{ ...portal, tmdb: { name, overview, still, runtime, airDate } | null }]
export function episodeDisplayName(episode) // tmdb.name || cleaned portal name ('Episode 3. 2026-09-11' → 'Episode 3')

// src/ui/detail-modal.js
export function createDetailModal({
  root,                       // #detail-overlay (hidden attr toggled by the modal)
  documentRef = document,
  escapeHtml,                 // main passes its escapeHtml
  imageUrl,                   // (portalOrProxyUrl, { variant }) => src   (main passes imageProxyService.getProxyUrl)
  callbacks: {
    fetchMeta(item, kind),                 // → Promise<metaJson|null>
    fetchSeasonMeta(item, seasonNumber),   // → Promise<seasonJson|null>
    fetchSeasons(item),                    // → Promise<[{ id, name, season_number, episode_count }]>  (throws 'This is not a series' for movies)
    fetchEpisodes(item, season),           // → Promise<[{ id, number, name }]>
    isSeriesHint(item),                    // → bool (category-based guess for instant layout)
    getMovieProgress(item),                // → { position, duration } | null
    getEpisodeProgress(seriesId),          // → { [episodeId]: { position, duration } }
    isInMyList(item), toggleMyList(item),  // toggle returns new bool
    isWatched(item), toggleWatched(item),  // toggle returns new bool
    onPlay(item, { resume }),              // movie
    onPlayEpisode(series, season, episode, { resume }),
    onOpenTitle(similarItem),              // More Like This click → main re-opens modal via router
    onClose(),                             // main syncs router / body scroll
    showToast(message, opts),
  }
}) → { open(item, { type = 'vod', kind = 'auto' }), close(), isOpen(), refreshListState() }
```

Rendering contract (F1 styles nothing — all CSS lives in `detail-modal.css`; markup is generated by the module into `root`):

```html
<div class="dm-backdrop"></div>
<div class="dm-panel" role="dialog" aria-modal="true" aria-labelledby="dm-title" tabindex="-1">
  <button class="dm-close" aria-label="Close">✕</button>
  <div class="dm-hero">
    <img class="dm-hero-img" alt="" loading="eager" decoding="async">   <!-- backdrop; fallback portal poster with class is-portrait (blurred cover + centred) -->
    <div class="dm-hero-shade"></div>
    <div class="dm-hero-content">
      <h2 class="dm-title" id="dm-title">…</h2>
      <div class="dm-actions">
        <button class="dm-btn dm-play">▶ Play</button>
        <button class="dm-icon-btn dm-list" aria-pressed="false" title="Add to My List">+</button>
        <button class="dm-icon-btn dm-watched" aria-pressed="false" title="Mark as watched">✓</button>
        <button class="dm-icon-btn dm-trailer" hidden title="Trailer">▶︎ Trailer</button>
      </div>
    </div>
  </div>
  <div class="dm-body">
    <div class="dm-main">
      <div class="dm-meta"><span class="dm-meta-item">2024</span>…<span class="dm-chip">4K</span></div>
      <div class="dm-genres"><span class="dm-genre">Crime</span>…</div>
      <p class="dm-tagline"></p>
      <p class="dm-overview"></p>
      <div class="dm-progress" hidden><span></span></div>   <!-- movie resume bar + "1h 02m left" -->
    </div>
    <aside class="dm-side">
      <div class="dm-side-row"><span class="dm-side-label">Cast:</span> <span class="dm-side-value">…</span></div>
      <div class="dm-side-row"><span class="dm-side-label">Director:</span> …</div>
      <div class="dm-side-row"><span class="dm-side-label">Category:</span> …</div>
    </aside>
  </div>
  <section class="dm-episodes" hidden>
    <div class="dm-episodes-head"><h3>Episodes</h3><select class="dm-season-select" aria-label="Season"></select></div>
    <ol class="dm-episode-list">
      <li class="dm-episode" data-episode-id="…" tabindex="0">
        <span class="dm-ep-num">1</span>
        <div class="dm-ep-still"><img …><span class="dm-ep-play">▶</span><div class="dm-ep-progress"><span style="width:40%"></span></div></div>
        <div class="dm-ep-text"><div class="dm-ep-row"><span class="dm-ep-title">Pilot</span><span class="dm-ep-runtime">58m</span></div><p class="dm-ep-overview">…</p></div>
      </li>
    </ol>
    <p class="dm-episodes-empty" hidden>No episodes found.</p>
  </section>
  <section class="dm-similar" hidden>
    <h3>More like this</h3>
    <div class="dm-similar-grid">
      <button class="dm-similar-card" data-id="…"><img loading="lazy"><span class="dm-similar-title">…</span><span class="dm-similar-meta">2015 · Series</span></button>
    </div>
  </section>
  <div class="dm-trailer-frame" hidden><iframe title="Trailer" allow="autoplay; encrypted-media" allowfullscreen></iframe></div>
</div>
```

Behaviour:
1. `open(item)` renders portal data synchronously (title, overview/description, year, category as `Category`, `actors` as Cast, `director`), sets `root.hidden = false`, adds `dm-open` to `documentRef.body` (CSS locks scroll), focuses `.dm-panel`, remembers the previously focused element to restore on close. Display title: strip trailing ` (English)` / ` (Hindi)` / ` (4K)` etc. — use a local regex; chips for `4K`/`HD` and language rendered in `.dm-meta`.
2. Then in parallel: `fetchMeta` → patch backdrop (`meta.backdrop`, else portal `screenshot_uri` with `is-portrait`), title (keep portal title if TMDB differs a lot? — use TMDB `title` only when its lowercase matches the cleaned portal title's first word; otherwise keep the portal title), tagline, genres, meta line via `buildMetaLine`, cast (TMDB cast names when present), trailer button (shown when `trailerKey`), More Like This (`similar`, up to 12). If `isSeriesHint(item)` or `meta.kind === 'series'` → `fetchSeasons(item)`; on `'This is not a series'` → treat as movie. For each season option (ascending `season_number`), the first selected is the next-up season; `fetchEpisodes` + `fetchSeasonMeta(item, season_number)` in parallel, merged with `mergeEpisodeMeta`. Episode progress bars from `getEpisodeProgress(item.id)` (`position/duration` → %). Clicking an episode row → `onPlayEpisode(item, season, episode, { resume: pct between 1 and 90 })`. Changing the select loads that season (cache per season inside the modal instance).
3. Play button: movie → `onPlay(item, { resume: !!progress && pct < 90 })`, label via `playButtonLabel`. Series → `pickNextUpEpisode` → `onPlayEpisode`. Disabled with `aria-busy` until seasons/episodes are known for series (show label `Play`).
4. `+` toggles list via `toggleMyList`, updates `aria-pressed`, glyph `+`/`✓`, `title`; `showToast('Added to My List' | 'Removed from My List', { type: 'success' })`. Watched button similar: toast `Marked as watched` / `Marked as unwatched`.
5. Trailer: sets iframe `src` to `https://www.youtube-nocookie.com/embed/<key>?autoplay=1&rel=0` and unhides `.dm-trailer-frame` (scrolls it into view); closing the modal clears `src`.
6. Close on `.dm-close`, `.dm-backdrop` click, Esc (`keydown` on `documentRef` while open — `stopPropagation` so the app's Esc handler does not also fire). Focus trap: Tab cycles within `.dm-panel`. `close()` → `root.hidden = true`, remove `dm-open`, restore focus, `onClose()`.
7. Race-safety: every async patch checks `this.openToken` captured at `open()`; a newer `open()` or `close()` discards late results. `refreshListState()` re-reads `isInMyList`/`isWatched`.
8. Errors: any callback rejection → the corresponding section stays hidden; never throws out of `open()`; no console.error for expected `'This is not a series'`.

CSS: panel `width: min(920px, 94vw)`, `margin: 3vh auto`, `background: #181818`, `border-radius: 8px`, hero `aspect-ratio 16/9` with padding-bottom fallback, shade gradient `linear-gradient(0deg,#181818 0%,rgba(24,24,24,0) 60%)`, `.dm-btn` white pill (black text) like the hero Play, `.dm-icon-btn` 40 px round outlined; episode row grid `48px 168px 1fr`, hover `background:#333`; similar grid `repeat(auto-fill, minmax(150px, 1fr))` with 2:3 posters; ≤768 px: single column body, hero `aspect-ratio 4/3`, episode still 120 px. `body.dm-open { overflow: hidden }`.

Tests (fake DOM as in Task B; no jsdom): `detail-meta` pure functions (runtime, meta line incl. seasons, next-up logic with in-progress and unwatched, labels, merge by number, display names) and modal contract (open renders portal title and calls `fetchMeta`; TMDB patch applies genres/backdrop; series path calls `fetchSeasons`→`fetchEpisodes`→`fetchSeasonMeta` and renders rows; Play routes to `onPlayEpisode` with next-up; `close()` restores `hidden` and calls `onClose`; stale async result ignored after close).

- [ ] Steps: read `index.html` `#detail-overlay` block, `src/styles/components.css` `.hero-btn` rules for visual parity, `src/utils/next-episode.js`, `src/utils/watch-status.js` (thresholds: in-progress > 5 s, watched ≥ 90 %) → failing tests → implement → CSS → `npm run test:unit` → commit `feat(ui): Netflix-style detail modal with episodes and More Like This`.

---

### Task D: Shell primitives — toast, router, nav dropdown, display titles

**Files:**
- Create: `src/ui/toast.js`, `src/ui/router.js`, `src/ui/nav.js`, `src/utils/display-title.js`, `tests/unit/toast.test.cjs`, `tests/unit/router.test.cjs`, `tests/unit/nav.test.cjs`, `tests/unit/display-title.test.cjs`
- Modify: `src/styles/nav.css`, `src/styles/toast.css` (pre-created empty)

**Exclusive files:** the files above.

**Parallel:** `wave: 1` · `depends_on: []` · `parallel_ok: true`

**Interfaces produced (consumed by F1/F2):**

```js
// toast.js
export function showToast(message, { type = 'info', duration = 3500, action = null /* { label, onClick } */, documentRef = document } = {}) → { dismiss() }
export function dismissAllToasts()
// Container <div class="toast-stack" role="region" aria-live="polite" aria-label="Notifications"> appended to body lazily; max 3 visible (oldest dismissed);
// toast markup <div class="toast toast-{type}" role="status"><span class="toast-msg"></span><button class="toast-action"></button><button class="toast-close" aria-label="Dismiss">✕</button></div>
// CSS: bottom-centre on mobile, bottom-right ≥768px, slide/fade in 200 ms, `.toast-error` left border --accent, `.toast-success` --success.

// router.js  (hash-based; no server changes)
export const TABS = ['home', 'movies', 'series', 'my-list', 'live'];
export function parseRoute(hash) → { tab: 'home'|'movies'|'series'|'my-list'|'live', search: string|null, titleId: string|null, player: boolean }
//   '#/movies' → movies; '#/search/rea%20cher' → { tab:'home', search:'rea cher' }; '#/series?title=100611' → titleId; '#/home?title=1&play=1' → player true; '' or unknown → home
export function buildHash({ tab, search, titleId, player }) → string
export function createRouter({ windowRef = window, onTab, onTitle /* (titleId|null) */, onPlayer /* (bool) */, onSearch /* (q|null) */ }) → {
  start(),              // reads current hash, fires callbacks once, listens to hashchange/popstate
  setTab(tab),          // pushState-style hash change (drops title/player/search)
  openTitle(id),        // adds ?title=id (push)
  closeTitle(),         // if state has title → history.back(); else no-op
  enterPlayer(),        // adds &play=1 (push)
  exitPlayer(),         // history.back() if state has player, else no-op
  setSearch(q|null),    // replaceState while typing (no history spam)
  current(),            // parsed route
}
// Guard: hashchange handler diffs previous vs next route and only fires the callbacks whose part changed. A `suppress` flag prevents re-entrancy when the app itself calls set*.

// nav.js
export function initScrollSolidNav(navEl, { windowRef = window, threshold = 10 }) → { destroy() }   // toggles class 'is-solid' on scroll
export function createCategoriesDropdown({ anchor, categories, formatTitle, isHidden /* (cat) => bool */, onSelect, documentRef = document }) → { open(), close(), toggle(), destroy(), setCategories(list) }
//   Renders <div class="nav-dropdown" role="menu" hidden> under anchor with groups: <div class="nav-dropdown-group"><div class="nav-dropdown-group-title">English</div><button role="menuitem" data-category-id>Latest Movies 4K UHD</button>…</div>
//   Grouping: category title starting with 'ENGLISH' → English, 'HINDI' → Hindi, else Other. Skip `isHidden(cat)` and id '*'. Keyboard: ArrowDown/Up moves focus, Esc closes, click outside closes. anchor gets aria-expanded.

// display-title.js
export function parseDisplayTitle(rawName) → { title, language: 'English'|'Hindi'|'Tamil'|'Telugu'|'Punjabi'|null, quality: '4K'|'HD'|'CAM'|null, year: '2024'|null, categorySuffix: 'HINDI | DUBBED SERIES'|null }
//   Handles: 'Reacher (Hindi) - HINDI | DUBBED SERIES', 'RAGEBAIT (English) (4K)', 'Moana (English)', 'Kill (2024)', 'Movie Name (Cam)', 'Movie [Cam]'; trims repeated spaces; never returns an empty title (falls back to the raw string).
export function displayTitle(itemOrName) → title string
export function titleChipsHtml(parsed, { showLanguage = true } = {}) → '<span class="title-chip title-chip-quality">4K</span><span class="title-chip">Hindi</span>' (empty string when nothing)
```

Tests: parse/build round-trips, callback diffing, `closeTitle` calling `history.back` only when a title is in state; toast max-3 + auto-dismiss with fake timers + action click; dropdown grouping/skip/keyboard; display-title table cases.

- [ ] Steps: read `index.html` nav block and `src/styles/layout.css` `.top-nav` rules; `src/utils/catalog-filters.js` (`formatCategoryRowTitle`, adult/CAM predicates you may want to reuse — import, don't copy) → failing tests → implement → CSS (`.top-nav` transparent gradient by default, `.top-nav.is-solid { background: #141414 }` — note F2 will add the class to the nav; nav.css only defines styles) → `npm run test:unit` → commit `feat(ui): toast stack, hash router, categories dropdown, display titles`.

---

### Task E: Live tiles, search grouping, Top 10 helpers

**Files:**
- Create: `src/utils/live-tiles.js`, `src/utils/search-results.js`, `src/utils/top10.js`, `tests/unit/live-tiles.test.cjs`, `tests/unit/search-results.test.cjs`, `tests/unit/top10.test.cjs`
- Modify: `src/styles/live.css`, `src/styles/top10.css` (pre-created empty)

**Exclusive files:** the files above.

**Parallel:** `wave: 1` · `depends_on: []` · `parallel_ok: true`

**Interfaces produced (consumed by F1/F2):**

```js
// live-tiles.js
export function channelInitials(name) → 'CN' ('CNN NEWS' → 'CN', 'BBC WORLD NEWS' → 'BW', '4K Sports' → '4S'; 1–2 uppercase chars; '?' when empty)
export function channelHue(name) → 0–359 deterministic (string hash)
export function channelTileHtml(channel, { logoUrl, escapeHtml, isPlaying = false }) → string
//   <div class="content-card is-channel" data-id="…"><div class="content-card-inner channel-tile" style="--channel-hue: 210">
//     <img class="channel-logo" src="…" alt="" loading="lazy" decoding="async" onerror="this.remove()">   (omitted when no logoUrl)
//     <div class="channel-initials" aria-hidden="true">CN</div>
//     <span class="live-pill">LIVE</span>
//     <span class="channel-number">123</span>   (channel.number when present)
//     <div class="content-card-info"><div class="content-card-name">CNN NEWS</div><div class="content-card-meta">News · English</div></div>
//   </div></div>
//   CSS (live.css): .channel-tile 16:9 (width 220px desktop / 150px mobile, padding-bottom fallback), background `hsl(var(--channel-hue) 30% 18%)` gradient, logo `object-fit: contain; padding: 14%`, initials centred 28px bold shown only when no logo (logo img present → `.channel-initials { display:none }` via sibling selector `.channel-logo + .channel-initials`), hover scale 1.08, `.live-pill` top-left red with dot.
// Note: the app's existing `.content-card` fixed widths (120/150px) must not apply to `.is-channel` — override with higher specificity in live.css.

// search-results.js
export function rankSearchResults(results, query) → sorted copy: exact title match > starts-with > word-boundary contains > contains; stable within groups; uses a cleaned lowercase title (strip '(English)' etc. via a local regex)
export function groupSearchResults(results, { isSeries /* (item) => bool */ }) → { series: [], movies: [], live: [] }   // item.type === 'live' → live
export function formatSearchSummary(groups) → 'No results' | '1 result' | '19 results · 3 series · 14 movies · 2 channels' (omit zero groups)
export function readRecentSearches(storage) → string[] (key 'iptv_recent_searches', max 8, newest first)
export function pushRecentSearch(storage, query) → string[] (dedupes case-insensitively, trims, ignores < 2 chars)
export function clearRecentSearches(storage)

// top10.js
export function top10RowItems(items) → first 10 items with `rank` (1-based) added (shallow copies)
export function rankBadgeHtml(rank) → '<span class="top10-rank" aria-label="Rank 3">3</span>'  (rank 10 renders as '10' with class top10-rank-two-digit)
// CSS (top10.css): `.content-row.is-top10 .swiper-slide { padding-left: 56px }` with the numeral positioned absolutely at the left of the poster, 96px, `font-weight: 900`, `color: #141414`, `-webkit-text-stroke: 3px #7a7a7a`, `line-height: 1`, bottom-aligned; two-digit slightly smaller (72px). Mobile: 48px numerals / 32px padding.
```

Tests: initials/hue determinism, tile html contains classes and omits img without logo; ranking order cases; grouping; summary strings; recent searches dedupe/limit; top10 rank badges.

- [ ] Steps: read `src/main.js` `contentCardHtml`, `handleSearchOverlay` (lines ≈ 533–690) and `src/styles/components.css` `.content-card*` rules to keep class names compatible → failing tests → implement → CSS → `npm run test:unit` → commit `feat(ui): live channel tiles, search grouping, Top 10 helpers`.

---

### Task F1: Browse integration — modal, hero backdrop, tiles, toasts, CW remove, My List empty state

**Files:**
- Modify: `src/main.js`, `index.html`, `src/styles/components.css`, `src/services/api.js`, `src/state/vod.js`, `src/services/storage.js`, `src/services/continue-watching.js`
- Test: `tests/unit/netflix-browse-integration.test.cjs`

**Exclusive files:** the files above.

**Parallel:** `wave: 2` · `depends_on: [A, C, D, E]` · `parallel_ok: false`

**Interfaces consumed:** Task A endpoints; Task C `createDetailModal` + `detail-meta.js`; Task D `showToast`, `parseDisplayTitle`/`displayTitle`/`titleChipsHtml`; Task E `top10RowItems`/`rankBadgeHtml`.

Requirements:
1. `api.js`: `fetchTitleMeta(id, { title, year, kind = 'auto', category })` → `GET /api/vod/:id/meta?...` (returns parsed JSON or `null` on non-OK); `fetchSeasonMeta(id, seasonNumber, { title, year })`. Both `AbortController`-free but dedupe in-flight per key in a `Map`.
2. Detail modal: replace the static `#detail-overlay` inner markup in `index.html` with an empty `<div class="detail-overlay" id="detail-overlay" hidden></div>`; delete the old `openDetailOverlay`/`closeDetailOverlay`/`renderDetailCast`/`formatDetailMeta`/`handleDetailPlay`/`handleDetailListToggle` bodies in `main.js` in favour of `this.detailModal = createDetailModal({...})` wired to: `apiService.fetchTitleMeta`, `fetchSeasonMeta`, `vodState.loadSeasons(item)` (must **not** change `viewMode`/hero — add an option `loadSeasons(series, { silent: true })` in `vod.js` that skips `viewMode` mutation and renders nothing), `vodState.loadEpisodes(season, { silent: true, series })`, `this.isSeriesCategory`, `storageService.getPlaybackPosition(id, 'vod')`, `storageService.getEpisodeProgressMap(id)`, `this.isInMyList/toggleMyList`, `this.isTitleWatched/toggleWatched`, `this.playVod(item)` / `this.playEpisode(series, season, episode, { startFromBeginning: !resume })`, `onOpenTitle` → `this.openTitle(similarItem)`, `showToast`. Keep the method name `openDetailOverlay(item, type)` as a thin wrapper that calls `this.detailModal.open(...)` so existing call sites (hero More Info, tile ℹ, search) keep working. Live items (`type === 'live'`) → play directly (no modal).
3. Tile click routing: in `handleContentCardClick` and search results, a **VOD tile click opens the modal** (`openDetailOverlay`); the hover **Play** button keeps direct play (`handleVodItemClick`). Season/episode tiles (`is-season`/`is-episode`) keep their current behaviour for the legacy drill-down. Hero **Play** keeps direct play; hero **More Info** → modal.
4. Playing an episode from the modal must set the same state `playEpisode` needs today (`vodState.currentSeries/currentSeason` + `cacheSeasonEpisodes`) so **Next episode** in the player keeps working — read `playEpisode`, `rememberEpisodePlayback`, `resolveNextEpisodeTarget` and set what they read (add a `vodState.setSeriesContext(series, season, episodes)` helper in `vod.js` if needed).
5. Hero: after `updateHeroBanner(content, 'vod')`, call `fetchTitleMeta` (guarded by the existing hero render token) and, when `meta.backdrop` exists, set `#hero-backdrop` to it with class `has-backdrop` (CSS `background-size: cover; background-position: center 20%`), crossfade via a `.is-swapping` opacity transition (300 ms); meta line = `buildMetaLine({...})` rendered as `<span class="hero-meta-item">` items + `<span class="dm-chip">` chips; genres as `.hero-genres` pills under the meta (max 3). Fix the blank hero after closing the player: `closeVideoOverlay` must not clear hero text; re-render only if `currentHeroContent` changed (inspect `refreshVodHomeAfterPlayback`/`updateHeroBanner` and add a regression test that `closeVideoOverlay` never sets `#hero-title` to empty).
6. Tiles (`contentCardHtml`): name → `displayTitle(item)`; add `titleChipsHtml(parsed, { showLanguage: false })` inside `.content-card-info` (4K/HD chips only — language stays in row titles); `<img loading="lazy" decoding="async">` for non-first rows (keep `eager` for the first two rows); `onerror` → replace with `.content-card-fallback` showing initials (`channelInitials`-style 2 letters — implement a tiny local helper or reuse Task E's `channelInitials` import). Hover preview meta shows year · genre · `⭐ rating` when present (from `item.rating`).
7. Top 10: the Most Watched group renders with `is-top10` on the row and slides from `top10RowItems`, each slide prefixed with `rankBadgeHtml(rank)`; row title "Top 10 today".
8. Continue Watching: hover chrome on CW tiles gets a `content-card-preview-btn remove` (✕, title "Remove from Continue Watching") that removes the position (`storageService.clearPlaybackPosition(id, type)` — add it, also clearing `iptv_episode_progress` for that series) and re-syncs the CW row; toast `Removed from Continue Watching`.
9. My List tab with 0 items: render `.empty-state` "Your list is empty. Add titles with + to find them here." (in `applyMyListBrowseView` path).
10. Toasts: `showError(message)` → `showToast(message, { type: 'error', duration: 6000 })`; `toggleMyList` → success toast; `toggleWatched` → toast; no `alert(` left in `main.js` (assert in test).
11. Tab switch: `handleCategoryTab` / `handleTabSwitch` → `window.scrollTo({ top: 0 })` before painting.
12. Tests (`netflix-browse-integration.test.cjs`): source-level assertions in the style of `browse-shell-ux.test.cjs` (no `alert(`; `createDetailModal(` wired; tile click → `openDetailOverlay`; `is-top10`; `clearPlaybackPosition` exists and removes both movie and episode progress — behavioural test through `storage.js` with the localStorage stub; `api.fetchTitleMeta` URL shape).

- [ ] Steps: read `main.js` regions (`contentCardHtml`, `handleContentCardClick`, `handleVodItemClick`, `openDetailOverlay*`, `updateHeroBanner`, `closeVideoOverlay`, `loadVodHomeRows`, `applyMyListBrowseView`, `showError`, `toggleMyList`, `toggleWatched`, `handleCategoryTab`), `vod.js` `loadSeasons/loadEpisodes`, `storage.js` positions → implement in that order, running `npm run dev:local` is **not** needed (the coordinator runs the browser QA) but `npm run build` must pass → `npm run test:unit` → commit `feat(browse): Netflix detail modal wiring, hero backdrops, tile chips, Top 10, toasts`.

---

### Task F2: Player / nav / router / live / search integration

**Files:**
- Modify: `src/main.js`, `index.html`, `src/styles/layout.css`, `src/styles/responsive.css`, `src/styles/video.css`, `src/utils/keyboard-shortcuts.js`
- Test: `tests/unit/netflix-shell-integration.test.cjs`

**Exclusive files:** the files above.

**Parallel:** `wave: 3` · `depends_on: [F1]` · `parallel_ok: false`

**Interfaces consumed:** Task B `createPlayerChrome`; Task D `createRouter`/`parseRoute`, `initScrollSolidNav`, `createCategoriesDropdown`; Task E `channelTileHtml`, `search-results.js`.

Requirements:
1. Player chrome: in `setupVideoTransportControls` create `this.playerChrome = createPlayerChrome({...})` with `onTogglePlay: () => this.toggleOverlayPlayback()`, `onToggleFullscreen: () => this.toggleVideoFullscreen()`, `onNextEpisode: () => this.playNextEpisode()`, `formatTime: formatPlaybackTime`. Call `setLive(this.isLivePlayback())` when a source starts (`playChannel` → true, `playVod`/`playEpisode` → false), `setPaused` from the video `play`/`pause` events, `flash('forward'|'back')` from the skip buttons and arrow keys, `flash('mute'|'unmute')` from `M`. Remove any now-duplicated inline behaviour in `main.js`.
2. Next-up: on the overlay video `ended` event while `currentPlaybackItem?.type === 'episode'` and `resolveNextEpisodeTarget()` yields an episode → `playerChrome.showNextUpCountdown({ title: <next episode display name>, seconds: 10 })`; cancel/hide on close, on manual Next, and when the user seeks back. Also when `duration - currentTime <= 12` and not yet shown → show once per episode (Netflix credits behaviour); playing the next episode hides it.
3. Keyboard (`keyboard-shortcuts.js`): add `ArrowUp`/`ArrowDown` → `volume-up`/`volume-down` (±0.1, clamp, unmute when raising from 0) and `k` → play/pause, `j`/`l` → −/+10 s; wire in `handleAppKeydown`; typing targets still skipped; existing tests updated.
4. Router: `this.router = createRouter({ onTab: (tab) => this.applyRouteTab(tab), onTitle: (id) => id ? this.openTitleById(id) : this.detailModal.close(), onPlayer: (on) => { if (!on) this.closeVideoOverlay({ fromRouter: true }); }, onSearch: (q) => q ? this.openSearchOverlay(q) : this.closeSearchOverlay({ fromRouter: true }) })`; tab buttons call `router.setTab`; `openDetailOverlay` → `router.openTitle(id)` before opening; modal `onClose` → `router.closeTitle()`; `openVideoOverlay` → `router.enterPlayer()`; `closeVideoOverlay` → `router.exitPlayer()` unless `fromRouter`; search typing → `router.setSearch(q)`. `openTitleById(id)` resolves the item via `this.resolveVodItem(id)` / `storageService.findCachedVodMovieById(id)`; when unknown (cold deep link) fetch `/api/vod/search?q=` is not available by id — fall back to opening the modal with `{ id, name: 'Loading…' }` and let `/meta` fill the title (the modal already tolerates sparse items). `router.start()` runs at the end of `init()` after categories load. Map: `home` ↔ `handleCategoryTab('all')`, `movies`, `series`, `my-list`, `live` ↔ `handleTabSwitch('live')`.
5. Nav: `index.html` top nav gets a **Live TV** tab (`data-category="live"`) after My List and a **Categories** button (`#nav-categories-btn`, chevron) after it; `initScrollSolidNav(navEl)`; `createCategoriesDropdown({ anchor: #nav-categories-btn, categories: store vodCategories, formatTitle: formatCategoryRowTitle, isHidden: adult/CAM predicate from catalog-filters, onSelect: (cat) => this.handleCategoryClick(cat) })` refreshed when categories load. Desktop (≥769 px) hides `#menu-toggle-btn` and the sidebar; mobile keeps the hamburger/sidebar. `layout.css`: `.top-nav` default `background: linear-gradient(180deg, rgba(0,0,0,.7) 10%, transparent)`, `.top-nav.is-solid { background: #141414 }`, transition 300 ms; active tab underline stays.
6. Live TV tab: `handleTabSwitch('live')` renders rows using `channelTileHtml(channel, { logoUrl: imageProxyService.getProxyUrl(channel.logo), escapeHtml: this.escapeHtml })` (replace the `type === 'live'` branch of `contentCardHtml`); keep sentinel paging; hide the hero on Live (already) and remove the empty gap above the first row (`.content-rows.hero-hidden { padding-top: calc(var(--nav-height, 70px) + 24px) }` — check the actual variable in `layout.css`). Player live mode via `playerChrome.setLive(true)`.
7. Search: rewrite `handleSearchOverlay` result rendering to use `rankSearchResults` → `groupSearchResults({ isSeries: this.isSeriesCategory })` → sections `<section class="search-group"><h3>Series (3)</h3><div class="search-grid">…tiles…</div></section>` for series, movies, live (omit empty); summary line via `formatSearchSummary`; titles via `displayTitle` (no ` - HINDI | …` suffix); empty input → "Recent searches" chips (`readRecentSearches`) with a "Clear" button, Enter/result click → `pushRecentSearch`; no results → "No results for “q”. Try a different title." ; keyboard: `ArrowDown/Up` moves `.is-focused` across result tiles, `Enter` opens the focused tile (modal for VOD, play for live), Esc closes. Tile click → modal (VOD) via `openDetailOverlay`.
8. Scroll restoration: remember `window.scrollY` per tab in a `Map` when leaving a tab and restore it on return via `handleCategoryTab` (overrides F1's scroll-to-top only when a saved position exists for that tab); See all → back restores the saved offset.
9. `video.css`: ensure `.video-overlay.is-live` rules from Task B are not overridden; remove the now-dead always-visible transport rules if they conflict with `chrome-idle`.
10. Tests: source-level + behavioural for `keyboard-shortcuts` additions; assert `createPlayerChrome(`/`createRouter(`/`channelTileHtml(`/`groupSearchResults(` are wired; `index.html` contains `data-category="live"` and `#nav-categories-btn`.

- [ ] Steps: read the relevant `main.js` regions (`setupVideoTransportControls`, `handleAppKeydown`, `handleTabSwitch`, `handleCategoryTab`, `enterLiveTab`, `renderLiveChannelRows`, `syncLiveChannelRows`, `handleSearchOverlay`, `openSearchOverlay`, `closeSearchOverlay`, `openVideoOverlay`, `closeVideoOverlay`, `playChannel`) → implement → `npm run build` passes → `npm run test:unit` → commit `feat(shell): player chrome, hash router, nav dropdown + Live tab, channel tiles, grouped search`.

---

## Wave 4 — Browser QA (coordinator)

Human-style pass with ego-browser on http://localhost:5173 covering every row of the spec §2 table, console + failed-request sweep per screen, mobile 390 px, keyboard-only pass. Each defect becomes a fix dispatch partitioned by file ownership; re-test after each fix wave until zero defects.

## Wave 5 — Finish

Final whole-branch review (most capable model), `npm run test:unit`, `npm run build`, memory-bank update (`project-overview`, `architecture`, `api-reference`, `file-map`, `key-patterns`, `configuration`), ledger close-out, single squash-free history on `feat/netflix-parity`.
