# Key Patterns & Lessons Learned

## Stalker Portal API Patterns

### Always Include `JsHttpRequest=1-xml`
Every API request to the Stalker portal MUST include `JsHttpRequest=1-xml` as a query parameter. Without it, the portal returns errors.

### Accept Both HTTP 200 AND 206
The Stalker portal returns HTTP 206 for some successful responses (not just 200). Code must handle both as success.

### Device Fingerprinting (TVIP s605)
The portal is strict about device identification. Required headers:
```
User-Agent: Tvip/5.0.98 s605
X-User-Agent: Model: TVIP s605; Link: Ethernet
Cookie: mac={MAC}; stb_lang=en; timezone=UTC; PHPSESSID=null; sn={SERIAL}; device_id={DEVICE_ID};
Referer: http://{HOST}:{PORT}/{CONTEXT_PATH}/
Host: {HOST}:{PORT}
Range: bytes=0-
Accept-Charset: UTF-8,*;q=0.8
```

### Rate Limiting (429 Response)
When the portal returns 429, it expects exponential backoff (30s, 60s, 90s). The code implements this with `attempt * 30000` ms delays.

### VOD `create_link` is Broken
The `vod/create_link` action doesn't work properly for VOD content. The workaround is:
1. Call `vod/get_ordered_list` with `movie_id`, `season_id=0`, `episode_id=0`
2. Extract the stream URL from the file entry (fields: `cmd`, `url`, `path`, `stream_url`, `link`)
3. Append a fresh IPTV stream token to the URL

### Token Locking to URLs
Stream tokens are locked to specific stream URLs. For VOD and episodes, each request MUST force-refresh the token (`getStreamToken(true)`) because the token from a previous request won't work for a new URL.

### Token Expiry
Tokens expire in approximately 3-5 minutes. The code uses a 240-second (4 minute) TTL and refreshes before actual expiry.

## Subtitle Architecture

### Subtitles are NOT on the Stalker Portal
Subtitles are fetched from OpenSubtitles API and stored on THIS iptv-proxy server only (in `db/subtitles.db`). They are NOT stored on or served via the Stalker portal.

### Subtitle Caching Flow
1. `GET /api/subtitles/search` checks SQLite cache first (key: vodId + season + episode + language)
2. On cache miss, queries OpenSubtitles API
3. `POST /api/subtitles/download` downloads SRT, converts to WebVTT, stores in SQLite
4. Subsequent requests serve from local cache (no OpenSubtitles API quota used)

### Daily Quota
OpenSubtitles has a daily download limit (typically 20/day). The server tracks usage in SQLite and returns 429 when exceeded.

### WebVTT Offset
SubtitleManager UI allows users to adjust subtitle timing offset (in ms). This is applied during SRT-to-WebVTT conversion.

### Overlay CC button (`subtitleManager.showButton`)
The `#subtitle-btn` lives in overlay chrome and starts CSS-hidden (`display: none` on `.subtitle-btn`, no HTML `hidden` / inline display). `showButton` must set both the `hidden` attribute and `style.display` (`inline-flex` / `none`) because either leftover `hidden` or CSS display will keep the button invisible. Hide for live. Parent should call `subtitleManager.showButton(true, 'vod')` from `playVod` / `playEpisode` and `showButton(false)` for live (and overlay close).

## Series Detection Pattern
To check if a VOD item is a series (not a standalone movie):
1. Call `vod/get_ordered_list` with `movie_id=X`, `season_id=0`, `episode_id=0`
2. If the response contains entries with `is_season` flag or `season_number` without `url`/`cmd`, it's a series
3. Cache result in `db/series.db` for 24 hours

## SQLite Patterns

### WAL Mode
All SQLite databases use `journal_mode = WAL` for better concurrency:
```javascript
this.db.pragma('journal_mode = WAL');
```

### Transaction Batching
When inserting multiple rows, use transactions for performance:
```javascript
const transaction = this.db.transaction((items) => {
    deleteStmt.run(seriesId);
    for (const item of items) {
        insertStmt.run(...item values...);
    }
});
transaction(seasons);
```

### Cache TTL Check Pattern
```javascript
if (row && (Date.now() - row.cached_at < CACHE_TTL)) {
    return row.value;
}
return null; // Cache miss or expired
```

## Express Route Patterns

### Static File Serving
```javascript
const isDev = process.env.NODE_ENV !== 'production';
if (isDev) {
    app.use(express.static(path.join(__dirname, 'public')));
} else {
    app.use(express.static(path.join(__dirname, 'dist')));
}
```

### JSON Body Parsing (for POST endpoints)
```javascript
app.post('/api/subtitles/download', express.json(), async (req, res) => {
    // req.body is now parsed JSON
});
```

### Catalog title ↔ TMDB matching
Do not take TMDB `results[0]`. Use `services/title-matcher.js`:
- Clean with `cleanTitleForApi`, require year for confident matches
- Exact year preferred; ±1 only with prefix/containment
- No year → near-exact cleaned title only
- Store `tmdb_id` / `imdb_id` on `vod_items` via `catalog-cache.setMatchIds`

### Error with Custom Code
```javascript
const err = new Error('Adult verification required.');
err.code = 'PIN_REQUIRED';
throw err;
// Later: if (err.code === 'PIN_REQUIRED') return res.status(401).json(...)
```
Empty file-lists are currently classified as `PIN_REQUIRED`. The player no longer prompts; it always sends `CONFIG.API.DEFAULT_VOD_PIN` (`0000`) and surfaces a normal playback error if the portal still refuses the title.

## HLS Manifest URL Rewriting
The proxy rewrites relative URLs in HLS manifests to absolute:
```javascript
manifest = manifest.replace(/^(?!#)(?!http)(.+)$/gm, (match) => {
    if (match.startsWith('http')) return match;
    return (streamBase + match).replace(/^https:\/\//i, 'http://');
});
```

## Agent Logging (Telemetry) — removed
The dead `fetch('http://127.0.0.1:7243/ingest/...')` telemetry calls (server.js, rating-service.js, rating-cache.js) were removed in the Sep 2026 QA wave; they produced ECONNREFUSED noise on every rating lookup. Do not reintroduce. `tests/unit/rating-na-cache.test.cjs` guards against it.

## QA wave 2 (Sep 2026) — lessons
- **403 loop root cause**: the portal issues one stream token per account. `tokenRefreshAttempts = 0` on `MANIFEST_PARSED` meant the cap never tripped (manifest always parses; segments 403). Success must be measured by a *fragment* loading. Never reset a retry budget on an intermediate success signal.
- **Server-side caches beat client-side throttles**: every VOD play was 3 serial portal calls (~2.5 s) and every category row a fresh portal fetch. `vod-link-cache` / `vod-list-cache` + reuse of `channelsCache` in `getStreamToken` cut play start to 0.75 s / 48 ms and list re-fetch to 2 ms.
- **Unconditional `sleep(500)` before every portal call** serialises nothing (concurrent callers all sleep then fire together) and still adds latency; `portal-scheduler.js` enforces spacing between *starts* across callers.
- **Frontend row loading**: fetching every category sequentially before one paint (Series tab: 59 fetches, ~80 s) is replaced by 6 eager + lazy `IntersectionObserver` rows and a per-row reconciler (`src/utils/home-rows.js`) with per-container Swiper init/update (`swiper-registry.js`) — never `destroyAll()` on a row flush.
- **Portal `year` is bogus for recent titles** (= added year, e.g. 2026); prefer `ratings.db`/TMDB year for hero meta and subtitle queries.
- **`formatCategoryRowTitle`** now emits `Latest Movies 4K UHD · Hindi` (Title Case only for ALL-CAPS portal names; mixed-case rec-row titles such as `Because you watched …`/`iZombie` pass through). Dropping the language previously produced duplicate row titles.
- **Adult filter** `ADULT_RE = /\b(?:adults?|xxx\b|porn(?:o|ography)?|erotic\w*|18\+)(?!\w)/i` lives verbatim in both `src/utils/catalog-filters.js` and `services/catalog-lang.js` (tests pin the mirror).
- **Desktop browsers are not TV receivers**: `/api/tv-debug/log` heartbeat POSTs are gated on `CONFIG.FEATURES.ENABLE_TV_DEBUG_LOG` (`?tvdebug=1` or TV user-agent), not on "not `/remote`".
- **Legacy `iptv_watch_history` names** may carry ` - ENGLISH | CATEGORY`; `stripLegacyCategorySuffix` cleans on read (records are not rewritten).
- **Mobile**: `.top-nav-center` must not be `display:none`; tabs are a second 44 px row (`--mobile-nav-height: 104px`). Swiper breakpoints must keep `slidesPerView: 'auto'` because `.content-card` has fixed widths (120/150 px) — numeric `slidesPerView` produces 60 px gaps.

## Player UX (feat/netflix-player-ux, merged locally on main)
Frontend-only. Resume / Continue Watching / My List reuse `storage.js` localStorage keys (`iptv_watch_history`, `iptv_my_list`, `iptv_playback_positions`, plus `iptv_playback_catalog` / `iptv_episode_progress` / `iptv_watched_overrides`). Continue Watching treats a title as in-progress after 5s and finished at 90% duration — that row is **not** the watched/taste bucket. Keyboard shortcuts skip seek/play-pause while typing in search.

**Fullscreen (2026-09-09):** Transport `#video-fullscreen` (and `F`, video double-click, TV remote `fullscreen-toggle`) calls `toggleVideoFullscreen` → Fullscreen API on `#video-overlay` so title / CC / transport stay visible. CSS `:fullscreen` / `.remote-fullscreen-fallback` stretches `.video-overlay-player` to the display (`object-fit: contain`). Escape exits fullscreen first and does not close the player; a short `ignoreEscapeCloseUntil` window covers browsers that leave fullscreen before the keydown reaches us. Closing the overlay also exits fullscreen. iOS fallback is `video.webkitEnterFullscreen`.

## Watched vs Continue Watching (2026-09-09)

Do not add to `iptv_watch_history` or upsert rec `watch_events` on play/click.

- **Movie watched / For You taste:** `position / duration >= 0.3` (or finished at 90%).
- **Series watched / taste:** at least **two** episodes that each meet that same 30%/finished rule.
- **Continue Watching:** still after ~5s of playback (existing rule). A few seconds can show here without entering taste.
- Poster tiles (Home, grids, search, My List, recs) show a check badge that toggles mark watched / unwatched. Unwatch removes history + `POST /api/vod/watch-events/remove` (also clears `rec_cache`).
- Helpers: `services/watch-status.js` (CJS) and `src/utils/watch-status.js`. On startup, `pruneWatchHistoryToThresholds` drops click-only leftovers (e.g. accidental "Kill").

**Local git (2026-08-20):** `main` fast-forwarded to `4bcf620` (one commit ahead of `origin/main`). Not pushed. The other remote branch `cursor/demo-catalog-netflix-80ab` was not merged.

**Local run (2026-08-20):** `npm run dev:local` is up — use http://localhost:5173 for the player UI.

**dev:local exit 0 (2026-09-09):** `startServer(PORT)` swallowed `EADDRINUSE` when called without a callback. The process had no listener, `process.on('exit')` closed rating/subtitle DBs, and it exited 0. Concurrently still started Vite (often `:5174`) proxying at a dead or hung `:3001`. Home stayed on Loading because it awaits `/api/vod/recommendations` after categories. A live `server.js` on `:3001` can still be unhealthy: TMDB∩catalog used to re-run `cleanTitleForApi` regexes for every TMDB row × ~8000 catalog rows and blocked `/health`. Fix: probe `/health`, reuse or next port, kill hung repo `server.js` / stale Vite, index catalog once for matching.

## Next episode (overlay Next)

`pickNextEpisode` advances by episode number (`number` / `series_number` / `episode_num`), not raw list order, so 1→2→3 still works if the season list is unsorted or several rows share an id.

Clicking Next calls `playEpisode(..., { startFromBeginning: true })`. That skips resume. `VideoPlayer.loadSource` must not copy the overlay `<video>` `currentTime` into the new source — that made the next episode start mid-stream and look like the same episode. Opening an episode from the catalog still resumes as before.

## VOD catalog freshness (2026-08-20)

Fixed: stale-while-revalidate now reaches the network. `resolveVodListCachePlan` (`src/utils/vod-cache.js`) forces `source: 'network'` when `useCache=false`, even if memory/localStorage are full. Memory cache older than 5 minutes (or missing `timestamp`) is shown then refreshed. Server `getVodList` is still not list-cached. Checked before the fix: UI had 2025-12-22 titles; live `/api/vod/5?page=1` had 2026-08-20 17:07 titles.

**Catalog flicker (2026-08-20):** Each stale category used to remount every Home/Movies/Series row (plus fadeIn + Swiper destroy) as portal refreshes landed ~500ms apart, often *before* the first full paint while Most Watched was still loading. `onRefresh` now only patches groups. `onRefreshSettled` paints once after `refreshingCategoryIds` is empty. The first paint uses `hydrateVodHomeGroupsFromCache`. Identical visible title ids skip the remount. `.catalog-ready` disables entrance animations after the first paint.

## Most Watched (2026-08-20)

Portal `vod/get_ordered_list` accepts `sortby=top`. On category `*` that is a real play ranking (`top` / `count` / `last_played`). English Latest Movies often has all zeros, so Home uses All + `top`, not one English category. `getVodList` must not re-sort `top` by `added`. Route is `GET /api/vod/most-watched` (before `:categoryId`). Home order: Continue Watching, My List, For You / Because / Trending (when `ENABLE_RECOMMENDATIONS`), Most Watched, catalog rows. Adult titles are dropped via `censored` / adult category id. `watched` / `views` are not real sort keys (portal falls back to oldest-first).

## Personalized recommendations (2026-09-09)

Playable-only rows from `POST /api/vod/recommendations`: taste overlap + TMDB trending/discover en/hi ∩ `vod_items` + portal most-watched signal. Star ratings via `ratings-enrich` → existing `getRating` (watched + row tiles only). Optional free OpenRouter rerank ≤20 (`services/openrouter/rerank.js`); cache in `rec_cache`. Feature flag `ENABLE_RECOMMENDATIONS` next to `ENABLE_MOST_WATCHED`.

**CAM (2026-09-09):** `isCamCategory` matches `\bcam\b` on the **category title** (`ENGLISH | CAM`, `HINDI | LATEST CAM MOVIES`). `isCamVodItem` is true when the category is CAM **or** the item display title has a Cam quality tag: `(Cam)`, `[Cam]`, ` Cam)`, ` | Cam`, standalone `\bcam\b` on `name` / `title` / `raw_name`. Do not match `camera` / `cameo` / `cambridge`. CAM is excluded from Home `filterCategoriesForTab` (same as adult), catalog sync / TMDB match / rec candidate pools / Because you watched / Trending / OpenRouter / ratings enrich / Most Watched / Home rec rows, `/api/vod/:id/rating` (returns N/A, no OMDb/TMDB), lazy Home rating badges, and series-detect / VOD M3U paging. After changing CAM rules, delete `rec_cache` in `db/catalog.db` so stale For You rows do not keep serving Cam titles.

**Follow-up QA (2026-09-09):**
- `TMDB_API_KEY` / `TMDB_READ_TOKEN` live in local `.env` (prefer `TMDB_READ_TOKEN`). Rec cache keys include `|tmdb=1` when configured so enabling TMDB after a cold run does not keep serving pre-TMDB rows. Home tiles prefer server-provided `item.rating` from recommendations before lazy `/rating` fetch.
- Browse ratings (2026-09-09): Movies / Series / See all / Search / My List / Continue Watching / Most Watched paint cached stars via `POST /api/vod/ratings/lookup` plus `attachRatingsToTiles` on list/search/most-watched. IntersectionObserver watches the **card** (hidden badges have no box). CAM / season / episode tiles never fetch. Uncached non-CAM titles may lazy-hit `/rating` as they scroll into view.
- Catalog sync previously followed portal EN-then-HI order, so For You · Hindi stayed empty for a long mid-sync window. `filterEnHiCategories` now interleaves en/hi.
- Do not cache rating `N/A` when OMDb/TMDB keys are missing; `hasCachedRating` ignores `N/A`; enrich skips network when keys unavailable (avoids spam).
- Local: Electron often owns `:3000` — use `PORT=3001` + `VITE_API_TARGET=http://localhost:3001`.

## VOD category sort (See all / grid)

See-all and sidebar category grids have **Sort**: Latest (`added`) | Most watched (`top`) | Rating (`rating`) | Name (`name`). Changing sort reloads page 1 with `GET /api/vod/:id?sortby=` and busts that category+sort list cache (`vodListCacheKey` = `${id}:${sort}`). Last choice is stored in `iptv_vod_sortby` **only after a successful load**. `loadMoviesInCategory` must not flip `this.sortby` until the fetch/cache hit succeeds — otherwise a dead Vite/proxy (`ERR_CONNECTION_REFUSED` on `sortby=added`) leaves the grid on Most watched posters while Latest becomes a no-op. Failures retry once (`withOneRetry` + `isTransientVodSortError`), keep the current grid, restore the status line, and use `formatVodSortFailureMessage` instead of a generic alert. Home rows always fetch `added` and do not show the control. Skip sort on Continue Watching, My List, recs, and Most Watched.

**Local proxy (2026-09-09):** Desktop Home is treated as a TV receiver and polls `/api/remote/events`. Against Electron (old `server.js`) that 404s forever. `nextRemotePollDecision` stops after 3 missing-endpoint failures. `sendTvDebugLog` sets `tvDebugUnavailable` after 404/405/501 and does not retry loudly.

**Browser QA (2026-09-09):** On http://localhost:5173 with Express `:3001`, category **ENGLISH | LATEST MOVIES 4K UHD** See all: Most watched first card `Bird Names (English)` (`428657`); Latest first card `Why Did I Get Married Again? (English)` (`443355`). Both `GET /api/vod/5?page=1&sortby=top|added` returned 200; grid updated; no alert. The earlier `Failed to sort` + `ERR_CONNECTION_REFUSED` was Vite/Express down (proxy to Electron `:3000` or no listener), not a cache-key overwrite.

## Poster hover actions (Play / My List / More info)

Home/Movies rows and See-all/sidebar **grids** share `contentCardPreviewHtml` + `handleContentCardClick`. The `.content-card-preview` bar (Play / + My List / ℹ) is CSS-hidden until `.content-card:hover`. Grid used to omit that markup, so See-all tiles (e.g. ENGLISH | LATEST MOVIES 4K UHD) had no hover chrome — only title/meta plus watched/rating badges. Preview `z-index` (130 on hover) stays above `.watched-badge` / `.rating-badge`. Hero `pointer-events` and ratings lookup are unrelated and must stay.

## VOD See all vs hero stacking (2026-09-09)

`.hero-content` is a full-height (`min-height: 80vh`) box with `z-index: 10`. `.content-rows` is only `z-index: 5` and pulls up over the hero (`margin-top: -60px`). Without a stacking context on `.hero-banner`, the empty hero box paints above the first Movies/Home row titles and swallows **See all** clicks (`elementFromPoint` hits `.hero-content`). Isolate the hero (`z-index: 1` on `.hero-banner`, below `.content-rows`) and set `pointer-events: none` on `.hero-content` / `auto` on `.hero-actions`. This is not a Swiper `preventClicks` or watched-badge issue.

## Home row trackpad / mouse-wheel (2026-09-09)

Home VOD rows use a non-passive `wheel` listener (`applySwiperRowWheel`) instead of Swiper `FreeMode` + `Mousewheel`. `forceToAxis` is on: only a dominant two-finger **horizontal** swipe (`deltaX`, axis lock) pans the row. Vertical wheel/trackpad is not converted to horizontal — the page scrolls. At the start/end of a row the event is not consumed. Do not enable Swiper `FreeMode` — it treats a tap as a drag and swallows `.content-card` clicks. Clicks stay on `preventClicks: false` / `threshold: 10`.

## End-user QA (ego-browser, 2026-08-20)

Clicked through Home / Movies / Series / My List / Search / Live TV / player on http://localhost:5173.

Working: movie playback + transport + keyboard; More Info; My List add/remove on the detail sheet; search finds titles; live channel can play; series season list can appear.

**Fixes landed (2026-08-20), unit tests 69/69:**
- Season/episode routing: `vod-click.js` + `toSeasonTile`/`toEpisodeTile`; home fetches use `preserveViewMode: true`
- Movies/Series/Home: `catalog-filters.js` (adult hidden on Home/Movies; Series is all series categories; friendly row titles)
- Resume after `loadedmetadata`; watch history only on actual play
- Ratings: UI sends `?title=&year=`; never use file-list `English /`; skip stale N/A cache
- CC shown on VOD/episode play; hero volume hidden when there is no trailer; live sidebar uses genre names; Swiper taps fire card clicks
- Live status no longer says failed while video is playing; mini player appears after closing an in-progress VOD

## OpenRouter free-model rerank (2026-09-09)

`services/openrouter/` ports Eduable’s free-model allowlist (Inkling first, `models` payload capped to 3, retryable statuses, 30s timeout). Defaults: referer/title for this IPTV player — not eduable.dev.

Hard token rules:
- Never send `reasoning: { effort: "high" }`. Omit `reasoning`, or send `{ exclude: true }` only.
- Rerank uses low temperature (`0.1`) and `max_tokens` ~256.
- `rerankCandidates({ watchList, candidates })` sends ≤20 compact candidates; drops any returned id not in the candidate set; on missing key / model failure returns deterministic candidate order (or `null` if `passthroughOnFailure: false`).
- Never commit `OPENROUTER_API_KEY`.

## QA fix wave (parallel subagents + ego-browser retest, 2026-09-11)

20 human-QA issues → 19 fixed (#17 adult/CAM sidebar kept as-is per owner). Unit suite 239/0. All fixes browser-retested live; final review verdict SHIP.

**Player (A):** CC button needed `pointer-events` fix; fatal streams render `#video-error-message` pill (never silent black 0:00) via `showPlayerError`, with bounded fatal-HLS retries; transport unmutes on user gesture; `.content-card:hover` scales 1.15 with all row ancestors `overflow: visible` (no clipping). HLS recovery (`MANIFEST_LOADED`/`FRAG_LOADED`) clears the error banner — a shown error must reflect current fatal state.

**Browse/playback (B):** confident movies direct-play without `/seasons` probe (one-shot seasons fallback on failure); slim rec/cached items hydrate from VOD cache before routing; CW rows backfill missing posters from cache and persist them; mini player only on close with >5s live progress (failed 0s playback never minis); episodes render E1-first; Home paints cached rows before recs/Most-Watched patch in; rating fetches dedupe in-flight per VOD id.

**Backend (C):** token retry preserves VOD force-refresh (only channel-cmd lookup is resilient); logo proxy resolves bare filenames against `misc/logos/120/` with `original/` fallback. 1548/1625 portal channels have empty logo strings — 📺 placeholders there are a portal data gap, not a proxy bug.

**Poll/cache/ratings (D):** remote poll 900ms→3000ms + stop-after-3; VOD movies cache capped 20 entries/1MiB (`pruneVodMoviesCache`, wired in `setCachedVodMovies`); TMDB strict title match + 5-vote gate (blind `results[0]` was the chronic-fallback cause); `OMDB_API_KEY` missing from `.env` disables the OMDb primary — set it to restore.

**Modal lifecycle (verification-found):** Escape closes subtitle modal first (early return, player underneath untouched); `closeVideoOverlay` also closes the modal on every path (✕, Escape, remote stop) so it can never strand over the page.

**Harness lessons:** ego-browser MCP can drop — the `ego-browser` CLI resumes spaces (`taskSpace(2)`); CDP session state (offline emulation) does NOT survive across CLI rounds, so fault-injection tests must run start-to-finish in one heredoc; `document.querySelector('video')` hits the hero video first — probe `#video-player-overlay` / `#mini-player-video` by id; player control bar auto-hides, wake it with mouse move before clicking CC.

**Known follow-ups (not fixed):** Movies view fetches categories serially (~1.3s each — parallelize); sequential repaint rating refetch (badge result cache); old CW entries with posters in no bucket stay poster-less; `main.js showError` uses native `alert()` (replace with toast); 120px logos upscale blurry in tiles (consider 320px + nicer fallback).

## Netflix-parity wave (brainstorm → spec → 5 waves of parallel subagents + ego-browser QA, 2026-09-11)

Scope: close every UI/UX + QoL gap vs Netflix that the portal allows. Delivered: hash router + deep links, Netflix-style detail modal (TMDB backdrop/logo/cast/certification/trailer/episode stills/More Like This), Top 10 row, 16:9 live tiles, transparent→solid nav + Categories dropdown, player chrome (auto-hide, speed, LIVE pill, next-up countdown, full-bleed), toasts with Undo, display-title cleaning, SWR list cache + warmer, `/api/vod/item/:id`, stale-token hardening. Suite grew 596 → 660+ green.

**Process that worked:** one coordinator (ego-browser space 4) + disjoint-file-ownership subagents; each agent gets a brief in `/tmp/nfx/briefs/` and writes `/tmp/nfx/reports/`; stage by path, never `git add -A` while agents run; coordinator restarts servers (agents never do); every defect round = fresh human-style QA sweep with `window.__qa` instrumentation (console.error/warn, window errors, unhandledrejection, fetch status/ms/X-Cache) → zero-error gate before shipping.

**Lessons (portal/CDN):**
- ONE stream token per account. A live-channel `create_link` re-mints `streamToken`, which silently kills every cached VOD URL in `vod-link-cache`. Symptom: first VOD play after watching live stalls exactly 30 s then 403/404 (CDN holds a stale-token request open with the STB UA; without the STB UA it 403s instantly). Fix: single `setStreamToken()` setter that always `dropAllStreams()`, plus upstream fetch timeout + one in-request token retry on 401/403/timeout.
- Client side, a fatal 403 during `loadSource` must not reject when a token refresh is already in flight — wait for `MANIFEST_PARSED` (bounded `MANIFEST_TIMEOUT`) or the spurious "Failed to play" toast appears while the stream actually starts.
- Portal `year` is often the *added* year → TMDB matching must retry year-less and then demand a near-exact title; never `results[0]`.
- After a list-cache TTL lapse every category row is a `MISS` storm (3–8 s each through the 500 ms scheduler). SWR (`HIT|STALE|MISS`) + a forced warmer every 240 s keeps browse at ≈ 7 ms; `peek()` lets the warmer skip what a user just refreshed.

**Lessons (UI):**
- Modal-first tiles: posters open the modal; Play is always an explicit affordance. Deep links may arrive before any row is loaded — resolve via `/api/vod/item/:id` and render a disabled skeleton (`__unresolved`); never persist `Loading…` placeholders into My List / history.
- Every visible title goes through `displayTitle()`; raw portal names stay for API calls. Player title format `Reacher · S1:E4 In a Tree` uses TMDB episode names when available.
- Trailer iframe lives inside `.dm-hero` (toggle `■ Stop trailer`); Escape stops the trailer before closing the modal.
- Full-bleed overlay player needs `width/height: 100%; max-width: none; aspect-ratio: auto` and scrims on `::before/::after` so controls stay legible on bright frames.
- Nav tab for Home is `data-category="all"`; CW remove button is `.content-card-preview-btn.remove`.

**Lessons (ego-browser harness):** `page.click` auto-scroll hangs on far-offscreen tiles → `scrollIntoView` via evaluate then `page.mouse.click(x, y)`; refs are invalidated after any `evaluate`; dropdowns close on ego's pre-action document click → open and pick via coordinate clicks; `Emulation.clearDeviceMetricsOverride` did not restore the desktop viewport — set an explicit override (1620×933) and reload; hash-only `goto` keeps `window.__qa`; make instrumentation idempotent because Vite HMR full-reloads mid-run when agents commit; macOS lacks `timeout` — use `curl -m`.

**Known follow-ups:** warmer refreshes only page 1/`added`; `channelsCache` is still a plain TTL; ≤480 px transport buttons are 34 px (pinned by css-mobile-nav test H8); `closeDetailOverlay()` bypasses trailer-first Escape (keyboard path is correct); `open()` on the same id refetches meta; series tab re-render of 550 cards ≈ 700 ms (profile `contentRowHtml`).

## Netflix QoL wave (2026-09-11, DND)

Closed remaining gaps vs Netflix web that do not need new portal APIs: hover jaw (400 ms, no `<video>` — one stream token), row fades + page jumps, search under nav, hero TMDB logo, My List grid, pause card / skip zones / volume persist / `?` help / `0–9` / `N`, modal More + current episode, `parseDisplayTitle` unification, subtitle appearance, Wave 5 robustness (LOAD_SUPERSEDED settle, allow-list `endsWith('.'+portal)`, meta `invalid_id`).

**Lessons:** `body.has-hover-card` must hide in-tile `.content-card-preview` or both chrome stack; poster `opacity: 0` until `.is-loaded` blanks the Home row if JS never adds the class — use a CSS `poster-in` animation instead; ego-browser `fill` on the search input may not fire `input` (debounce never runs) — type or dispatch `input`; `document.querySelector('video')` is still the hero video.

**Still not Netflix (no data / out of scope):** profiles, match %, Skip Intro, tile trailer autoplay, EPG now-playing, notifications.

## Hover jaw stealing poster clicks and row wheel (2026-09-12)

**Symptom:** After the 400 ms hover jaw appears, clicking the poster does nothing (only ℹ opens the sheet) and a horizontal trackpad swipe no longer pans the row.

**Root cause:** `#hover-card` is `position: fixed` on `document.body` with `pointer-events: auto` and an inline `pointerEvents = 'auto'` in `positionOver`. It sits over the tile, so clicks land on `.hover-card-art` (no handler) and `wheel` never reaches `applySwiperRowWheel`.

**Fix:** Jaw/art/title are `pointer-events: none`; Play / + / ℹ stay `auto`. A non-button jaw click fires `onInfo`. Wheel on the jaw or the attached row hides the jaw (and a jaw-wheel is redispatched onto the tile). `openDetailOverlay` also `hoverCard.hide()`. The jaw must stay `transform: none` — `.content-card:hover` is already `scale(1.15)` (`tests/unit/css-mobile-nav.test.cjs`); stacking `scale(1.35)` on `getBoundingClientRect()` (which includes that hover scale) was a second zoom (~1.55×) that overlapped neighbors. The jaw sheet is transparent and `.hover-card-art` is `opacity: 0` so the tile `.watched-badge` (z-index 12) stays visible through it; Play / + / ℹ keep the dark bar. Pinned by `tests/unit/hover-card.test.cjs`.
