# Architecture

## System Architecture

```
Browser / IPTV Player
    |
    v
iptv-proxy (Express on PORT 3000)
    |-- Web UI (Vite dev on 5173, or dist/ in prod)
    |-- API Routes (/api/*)
    |-- Stream Routes (/stream/*, /vod/*)
    |-- Image Proxy (/api/image)
    |
    v
Stalker Portal (STB_HOSTNAME:STB_PORT/STB_CONTEXT_PATH)
    |-- Authentication (handshake, get_profile)
    |-- Channel listing (itv/get_all_channels)
    |-- VOD listing (vod/get_ordered_list, sortby=added|top|rating|name)
    |-- Stream link creation (itv/create_link)
    |
    v
Video CDN (HLS streams with token auth)
```

## Authentication Flow

1. **Handshake**: `POST /server/load.php?type=stb&action=handshake` with random pre-token
2. **Token Response**: Portal returns auth token, stored in `authToken`
3. **Profile Verification**: `POST /server/load.php?type=stb&action=get_profile` to verify auth
4. **Token Caching**: Auth token cached for 240s (4 min), auto-refreshed on expiry

## Token Management (Two Tokens)

| Token | Purpose | TTL | Storage |
|-------|---------|-----|---------|
| Auth Token | API request authorization | 240s (4 min) | In-memory (`authToken`, `authTokenTime`) |
| Stream Token | Appended to stream URLs for playback | 240s (4 min) | In-memory (`streamToken`, `streamTokenTime`) |

- Both tokens checked via `isAuthTokenExpired()` / `isStreamTokenExpired()`
- Stream token obtained by calling `itv/create_link` on first channel. `getStreamToken` reuses `channelsCache` when populated (skips the 1,625-row `itv/get_all_channels` call)
- **CRITICAL**: VOD/episode requests force-refresh the stream token (`getStreamToken(true)`) because tokens are locked to specific URLs
- **The portal honours effectively one stream token per account**: every `create_link` (live or VOD, any client) invalidates previously issued stream URLs. Every token mint therefore calls `vodLinkCache.dropAllStreams()`; two players on the same account ping-pong 403s, which the frontend now caps (see `video-player.js` below)

## Stream URL Generation

### Live Channels
1. `createLiveStreamUrl(channelCmd)` -> `itv/create_link` with channel's `cmd` field
2. Returns URL with embedded token
3. Proxy rewrites relative URLs in HLS manifests to absolute

### VOD Movies
1. `createVodStreamUrl(movieId)` -> Uses file-list workaround (NOT `vod/create_link` which is broken)
2. Gets file list via `vod/get_ordered_list` with `movie_id`
3. Extracts stream URL from file entry (fields: `cmd`, `url`, `path`, `stream_url`, `link`)
4. Appends fresh IPTV token to URL
5. Returns tokenized URL

### VOD Episodes (Series)
1. `createEpisodeStreamUrl(seriesId, seasonId, episodeId)` -> Same file-list workaround
2. Gets file list with `movie_id`, `season_id`, `episode_id`
3. Extracts stream URL and appends fresh token
4. PIN is auto-applied as `0000` on every VOD/episode stream URL (frontend + server). The player never prompts.

### VOD stream URL cache (`services/vod-link-cache.js`)
- Keyed `movie:<id>:<pin>` / `episode:<series>:<season>:<episode>:<pin>`; tokenised URL TTL 200 s, file-list TTL 10 min, in-flight dedupe (two simultaneous plays mint once)
- `?_refresh=<ts>` on `/vod/:id` bypasses the URL cache (still uses the file-list cache → a 403 recovery costs one `create_link`)
- Any token mint clears all cached stream URLs (portal invalidates them). Measured: first play 0.75 s (was ~2.5 s), repeat play 48 ms
- `fetchVodManifest(title, tag, { buildUrl, refresh })` wraps `services/vod-manifest-fetch.js` `fetchManifestWithRetry`: the tokenised URL is built *inside* the helper so that a 401/403, an upstream timeout (`VOD_UPSTREAM_TIMEOUT_MS`, 8 s — the stale-token CDN stall is ≈ 30 s) or a network error drops the cached URL (`invalidateVodStream`), re-mints the token and retries once within the same request. Native-HLS TVs (no `_refresh` loop) therefore get a working manifest in one round-trip; the browser's first Play after a live channel went from 30 s to ≈ 1 s
- `setStreamToken(token, source)` is the single assignment site for `streamToken`; it calls `vodLinkCache.dropAllStreams()` whenever the value changes (VOD or live mint)
- Logs `[VOD CACHE] miss|hit|refresh <key>`

## Caching Strategy

### In-Memory Cache (server.js)
| Data | TTL | Variables |
|------|-----|-----------|
| Channels list | 5 min | `channelsCache`, `channelsCacheTime` |
| Categories (per type) | 5 min | `categoriesCache[cacheKey]` |
| Auth token | 4 min | `authToken`, `authTokenTime` |
| Stream token | 4 min | `streamToken`, `streamTokenTime` |
| VOD list pages | 5 min fresh / 30 min stale | `services/vod-list-cache.js` stale-while-revalidate, key `${categoryId}:${page}:${sortby}:${search}`, LRU-capped, `structuredClone` on read; `/api/vod/:categoryId` and `/api/vod/most-watched` set `X-Cache: HIT|STALE|MISS` (HIT ≈ 7 ms vs 3–8 s portal). `STALE` is served instantly and triggers one background `refresh()`. `services/vod-warm.js` force-refreshes Most Watched + page 1 of every browsable category every 240 s so the fresh TTL never lapses for the browse path (`VOD_WARM_CACHE=false` disables) |
| Categories (vod) | 30 min fresh / 24 h stale | same SWR cache (`categories:vod`) |
| VOD stream URLs | 200 s | `services/vod-link-cache.js` (see above) |
| Title metadata (TMDB) | 7 d found / 1 d not-found | `db/meta.db` via `services/title-meta-cache.js`; in-flight dedupe; stale-found on TMDB error |

### SQLite Persistent Cache (services/)
| Database | Tables | TTL | Purpose |
|----------|--------|-----|---------|
| `db/series.db` | series, seasons, episodes | 24h | Series hierarchy |
| `db/ratings.db` | ratings | 30 days (real) / 3 days (`N/A`) | IMDB ratings from OMDb/TMDB. Rows carry `query_title` (the cleaned title actually sent to the API) and `reason` (`not_found`, `low_votes`, `no_key`…). A cached `N/A` is honoured when `query_title` matches the current cleaned title (case-insensitive) and refetched only on mismatch or legacy `NULL` — this closed the "Cache HIT → TMDB → Stored" loop on every hover. Garbage titles are not written. |
| `db/subtitles.db` | subtitle_cache, quota | Permanent + daily quota | Subtitle VTT content |
| `db/catalog.db` | vod_items, sync_state, watch_events, rec_cache | Persistent log | EN/HI playable catalog + watch events (~200) + rec cache keyed by historySignature×catalogSyncVersion (`|tmdb=1` when TMDB configured). `vod_items.tmdb_id` is written back by `/meta` matches; `GET /api/vod/item/:id` reads a row as a portal-shaped tile for deep links |
| `db/meta.db` | title_meta | 7 d / 1 d | TMDB detail payloads for `/api/vod/:id/meta` and `/meta/season/:n` (backdrop, logo, cast, certification, trailer key, seasons, similar candidates) |

### Title metadata (Netflix-style detail modal)
- `services/title-meta.js` matches portal name+year → TMDB via `title-matcher` (year-bound, then year-less near-exact); one detail request with `append_to_response`; adult/CAM never sent
- `similar` = TMDB recommendations+similar mapped onto **playable** `vod_items` (tmdb_id → cleaned title+year), padded with newest same-category rows; the mapping is recomputed on read so tiles follow the live catalog
- Images are proxied same-origin through `/api/image` (`services/image-allowlist.js` allows `image.tmdb.org`, `img.youtube.com`, `i.ytimg.com`)

### Catalog sync (EN/HI)
- Categories whose title starts with `ENGLISH` or `HINDI`; adult and CAM (`\bcam\b` on category title) dropped from sync. Rec/rating/Most Watched paths also drop items whose `name`/`title`/`raw_name` has a Cam quality tag.
- Sync order: `filterEnHiCategories` interleaves en/hi (not portal EN-then-HI) so Hindi appears before all English categories finish
- Newest-first via existing `getVodList(..., sortby=added)`
- Cold start / weekly or `?full=1`: page each category to the end
- Incremental: stop at first page where every portal id is already in `vod_items`
- Optional background sync on server start + interval (`CATALOG_SYNC_ON_START`, delay/interval env vars)
- Title↔TMDB matching uses cleaned title + year (strict; never blind `results[0]`)

## Request Flow Details

### API Request Pipeline (`apiRequest()`)
1. Append `JsHttpRequest=1-xml` to query params (CRITICAL: always required by portal)
2. Rate limiting: `services/portal-scheduler.js` serialises callers and guarantees ≥ `CONFIG.requestDelay` (500 ms) between consecutive portal request *starts* (re-check loop, so early timers cannot shave it). Replaces the old unconditional `sleep(500)` per attempt — a request that finds the gap already satisfied starts immediately
3. Set exact headers matching TVIP s605 device (User-Agent, X-User-Agent, Cookie, etc.)
4. Accept both HTTP 200 and 206 as success (portal returns 206)
5. On 429 (rate limit): exponential backoff (30s, 60s, 90s)
6. On other errors: retry up to 3 times with 1s, 2s, 3s delays

### HLS Manifest Handling
- For `.m3u8` responses, proxy rewrites relative URLs to absolute
- Preserves token in URLs
- Forces HTTP (replaces `https://` with `http://`) for compatibility

## Frontend Architecture

### Entry Point: `src/main.js`
- Class `IPTVApp` with three `VideoPlayer` instances (main, hero, mini)
- Default tab: 'home' (`#/home`); tabs Home / Movies / Series / My List / Live TV + Categories dropdown (`src/ui/nav.js`)
- Feature flags in `src/config.js` (mini player, watch history, my list, playback resume, etc.)
- Poster hover chrome (`contentCardPreviewHtml` / `handleContentCardClick`) is shared by Home rows and See-all/category grids so Play / My List / More info appear on hover in both layouts.
- **Modal-first tiles**: clicking a poster opens the detail modal (`src/ui/detail-modal.js`) rather than playing; Play is explicit (tile hover ▶, modal Play/Resume, or `?play=1` deep link). Series play resolves the next episode via `next-episode.js`.
- **Hash router** (`src/ui/router.js`): `#/home|movies|series|my-list|live`, `#/category/<id>`, `#/search/<q>`, `?title=<id>` opens the modal on load; `openTitleById` resolves from loaded rows → Continue Watching / My List / playback catalog → `GET /api/vod/item/:id`; unresolved titles render a disabled modal skeleton (`__unresolved`) and are never written to My List / history.
- **Player chrome** (`src/ui/player-chrome.js`): auto-hide after 3 s (`chrome-idle`), click-to-toggle flash glyph, left/right skip zones, persisted volume/mute, pause title card, `#player-help` (`?`), buffering ring, seek tooltip, speed menu, `is-live` pill, `.player-next-up` countdown with **Watch credits**. Overlay player is full-bleed (`video.css`).
- **Hover jaw** (`src/ui/hover-card.js`): 400 ms delay, Play / My List / More Info over the poster; no `<video>` (one stream token). `body.has-hover-card` hides the old in-tile preview.
- **Toasts** (`src/ui/toast.js`): `showToast(msg, { type, action })`; My List removal offers Undo; playback errors read `Couldn't play "<displayTitle>" (<reason>)`.
- **Display titles** (`src/utils/display-title.js`): every visible title (tile, hero, modal, toast, player) goes through `displayTitle(item)` so `(English)`/`(4K)`/` - HINDI | DUBBED SERIES` never leak into the UI; the raw portal name is still used for API/search/rating calls.

### State Management: `src/state/`
- `store.js` - Central state store
- `channels.js` - Channel state
- `vod.js` - VOD state. `loadMoviesInCategory(category, initialPage = 1, useCache = true, options = {})` sets `viewMode = 'movies'` unless `options.preserveViewMode === true` (home-row prefetch must not clobber seasons/episodes). `options.sortby` (`added|top|rating|name`) is forwarded to `fetchVodMovies` and included in memory/localStorage cache keys so See-all sort changes do not reuse stale Latest pages. Cache source is chosen by `resolveVodListCachePlan`; `useCache=false` always hits the network. Stale memory/localStorage is shown immediately, then refreshed; `options.onRefresh` patches row data and `options.onRefreshSettled` paints once after every in-flight category refresh finishes. The first Home/Movies/Series paint hydrates from `categoryCache` so mid-load refreshes do not remount the list.

### Frontend Services: `src/services/`
- `api.js` - API client
- `video-player.js` - HLS.js wrapper. First-manifest wait (`waitForInitialManifest`): a fatal 403 while the token-refresh path is already running (`isRefreshingToken` / settle re-check) does **not** reject `loadSource` — the wait continues until `MANIFEST_PARSED` from the refreshed URL, bounded by `manifestTimeoutMs` (45 s → `PlaybackError MANIFEST_TIMEOUT`); a failed refresh or the cap trip fails the wait (`failPendingManifestWait`); a newer `loadSource`/destroy supersedes it (`cancelPendingManifestWait`). 403 handling: max 3 token refreshes per 90 s sliding window (timestamps, pruned); the window is cleared only by `FRAG_LOADED`/`FRAG_BUFFERED` after a refresh — never on `MANIFEST_PARSED` (the old reset there made the loop infinite). 403s within 2 s of a completed refresh are ignored (settle window; a *fatal* one schedules a single re-check). On cap: `hls.stopLoad()`, position kept, error pill "Stream token was rejected repeatedly — another device may be streaming…" with a **Retry** button (`appendRetryButton` → `retryLastSource()` reloads with a fresh `_refresh` and clears the cap). `lastKnownPosition` (from `timeupdate`) guards the post-refresh seek. Refresh continuations are session-guarded (`hlsInstance` captured before `await`)
- `image-proxy.js` - Image loading via `/api/image`
- `storage.js` - localStorage wrapper (watch history, my list, playback positions)
- `continue-watching.js` - Builds the Home Continue Watching row from playback catalog + in-progress positions (~5s). Taste/`iptv_watch_history` is separate (30% movie / two series episodes). `orderVodHomeGroups` places Continue Watching, My List, then For You / Because / Trending, then Most Watched, then catalog rows
- `watch-status.js` - Shared watched vs Continue Watching thresholds and poster badge helper
- `rec-engine.js` - Deterministic playable-only recs (taste + TMDB ∩ catalog + portal top), optional OpenRouter rerank ≤20, cache in `rec_cache`
- `ratings-enrich.js` - OMDb/TMDB `getRating` for watched + rec-row tiles only (concurrency ~3); `lookupCachedRatings` / `attachRatingsToTiles` for cache-only list paint; never whole-catalog rate sync; never CAM category or Cam-tagged titles
- `subtitle-manager.js` - Subtitle UI management; `showButton(show, contentType)` toggles overlay `#subtitle-btn` (`hidden` + `style.display`; live always hidden)
- `rating-service.js` - Frontend rating display (`lookupRatings` batch cache read + lazy `/rating` for uncached non-CAM)

### Player / browse UX helpers: `src/utils/`
- `swiper-manager.js` - Home/catalog row carousels; wheel listener maps trackpad/mousewheel to horizontal row scroll
- `swiper-row-wheel.js` - `applySwiperRowWheel` / `ROW_MOUSEWHEEL` (`forceToAxis: true`, axis lock; vertical wheel leaves the page; no FreeMode so clicks still fire)
- `keyboard-shortcuts.js` - Esc / F fullscreen / Space / seek key resolver (skips typing targets)
- `my-list-view.js` - My List tab tiles + count
- `next-episode.js` - Next episode picker for series overlay (number order; Next starts at 0:00)
- `player-title.js` - Overlay title for movies vs episodes
- `vod-click.js` - Search/catalog click routing (open title, not leftover episode)
- `most-watched.js` - Home Most Watched row from `/api/vod/most-watched` (adult, CAM category, and Cam-tagged titles dropped)

### Development vs Production
- **Dev**: Vite on port 5173. Default proxy target is Express `:3000`. When packaged Electron already owns `127.0.0.1:3000`, run Express on `:3001` and set `VITE_API_TARGET=http://localhost:3001` (`npm run dev:local` does this). `startServer` without a callback exits **1** on bind failure (never silent 0). Catalog sync is armed only after listen. TMDB∩catalog matching indexes titles once so Home `/api/vod/recommendations` does not starve the event loop.
- **Prod**: Express serves built files from `dist/`, static files from `public/`
